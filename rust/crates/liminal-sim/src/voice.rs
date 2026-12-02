//! Voice chat mixer and codec.
//!
//! Ported from `src/coop/VoiceChat.ts` (and the Rust draft's `voice.rs`):
//! 16 kHz mono capture, 20 ms frames, linear resampling, distance gain and
//! left/right panning, 3 s stale-peer expiry, latency-bounded jitter buffers and
//! push-to-talk gating.
//!
//! This module is pure DSP + buffering: device I/O (cpal) and transport
//! (UDP/TCP or WebSocket) live in the app crate, keeping the mixer testable.

use crate::coop::spatial_gain_and_pan;
use crate::math::Vec3;
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const VOICE_RATE: u32 = 16_000;
pub const FRAME_SAMPLES: usize = 320; // 20 ms at 16 kHz
pub const MAX_JITTER_SAMPLES: usize = VOICE_RATE as usize / 2; // 500 ms
pub const STALE_PEER: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VoiceTransport {
    /// Host relays datagrams between peers.
    Host,
    /// Client sends to and receives from the host.
    Client,
    /// Local only (no network): used for mic monitoring tests.
    Offline,
}

/// 20 ms frame produced by the capture resampler.
pub type VoiceFrame = Vec<i16>;

/// Linear-interpolating capture resampler, matching `CaptureResampler`.
#[derive(Debug)]
pub struct CaptureResampler {
    input_rate: u32,
    buffer: Vec<f32>,
    position: f32,
    frame: VoiceFrame,
}

impl CaptureResampler {
    pub fn new(input_rate: u32) -> Self {
        Self {
            input_rate: input_rate.max(1),
            buffer: Vec::with_capacity(4096),
            position: 0.0,
            frame: Vec::with_capacity(FRAME_SAMPLES),
        }
    }

    /// Push mono f32 samples; returns any complete 16 kHz frames.
    pub fn push(&mut self, input: &[f32]) -> Vec<VoiceFrame> {
        self.buffer.extend_from_slice(input);
        let step = self.input_rate as f32 / VOICE_RATE as f32;
        let mut frames = Vec::new();
        while self.position + 1.0 < self.buffer.len() as f32 {
            let index = self.position.floor() as usize;
            let fraction = self.position.fract();
            let sample =
                self.buffer[index] * (1.0 - fraction) + self.buffer[index + 1] * fraction;
            self.frame
                .push((sample.clamp(-1.0, 1.0) * 32767.0) as i16);
            self.position += step;
            if self.frame.len() == FRAME_SAMPLES {
                frames.push(std::mem::replace(
                    &mut self.frame,
                    Vec::with_capacity(FRAME_SAMPLES),
                ));
            }
        }
        let consumed = self.position.floor() as usize;
        if consumed > 0 {
            let take = consumed.min(self.buffer.len());
            self.buffer.drain(..take);
            self.position -= consumed as f32;
        }
        frames
    }
}

/// Per-remote jitter buffer and playback state.
#[derive(Debug)]
pub struct RemoteVoice {
    samples: std::collections::VecDeque<f32>,
    previous: f32,
    current: f32,
    phase: f32,
    pub last_packet: Instant,
    pub packets_received: u64,
    pub samples_dropped: u64,
}

impl Default for RemoteVoice {
    fn default() -> Self {
        Self {
            samples: std::collections::VecDeque::with_capacity(MAX_JITTER_SAMPLES),
            previous: 0.0,
            current: 0.0,
            phase: 0.0,
            last_packet: Instant::now(),
            packets_received: 0,
            samples_dropped: 0,
        }
    }
}

impl RemoteVoice {
    /// Queue a decoded frame, bounding latency by dropping the oldest audio.
    pub fn push_frame(&mut self, frame: &[i16]) {
        self.last_packet = Instant::now();
        self.packets_received += 1;
        if self.samples.len() + frame.len() > MAX_JITTER_SAMPLES {
            let excess = self.samples.len() + frame.len() - MAX_JITTER_SAMPLES / 2;
            self.samples_dropped += excess as u64;
            self.samples.drain(..excess.min(self.samples.len()));
        }
        self.samples
            .extend(frame.iter().map(|s| *s as f32 / 32768.0));
    }

    pub fn queued_samples(&self) -> usize {
        self.samples.len()
    }

    fn next_sample(&mut self, step: f32) -> f32 {
        self.phase += step;
        while self.phase >= 1.0 {
            self.previous = self.current;
            self.current = self.samples.pop_front().unwrap_or(0.0);
            self.phase -= 1.0;
        }
        self.previous + (self.current - self.previous) * self.phase
    }
}

/// Mixes all remote voices into a stereo output at the device rate.
#[derive(Debug, Default)]
pub struct VoiceMixer {
    pub remotes: HashMap<u64, RemoteVoice>,
    pub positions: HashMap<u64, Vec3>,
    pub listener_position: Vec3,
    pub listener_yaw: f32,
    pub master_gain: f32,
}

impl VoiceMixer {
    pub fn new() -> Self {
        Self {
            remotes: HashMap::new(),
            positions: HashMap::new(),
            listener_position: Vec3::ZERO,
            listener_yaw: 0.0,
            master_gain: 1.0,
        }
    }

    pub fn receive(&mut self, id: u64, frame: &[i16]) {
        self.remotes.entry(id).or_default().push_frame(frame);
    }

    pub fn set_listener(&mut self, position: Vec3, yaw: f32) {
        self.listener_position = position;
        self.listener_yaw = yaw;
    }

    pub fn set_peer_position(&mut self, id: u64, position: Vec3) {
        self.positions.insert(id, position);
    }

    /// Fill an interleaved stereo buffer. `output_rate` is the device rate.
    pub fn fill_stereo(&mut self, out: &mut [f32], output_rate: u32) {
        let step = VOICE_RATE as f32 / output_rate.max(1) as f32;
        let listener = self.listener_position;
        let yaw = self.listener_yaw;
        let stale = STALE_PEER;
        self.remotes
            .retain(|_, remote| remote.last_packet.elapsed() < stale);

        for frame in out.chunks_mut(2) {
            let mut left = 0.0;
            let mut right = 0.0;
            for (id, remote) in &mut self.remotes {
                let sample = remote.next_sample(step);
                let position = self.positions.get(id).copied().unwrap_or(listener);
                let (gain, pan) = spatial_gain_and_pan(listener, yaw, position);
                left += sample * gain * (1.0 - pan).sqrt();
                right += sample * gain * (1.0 + pan).sqrt();
            }
            let gain = self.master_gain.clamp(0.0, 2.0);
            frame[0] = (left * 0.7 * gain).clamp(-1.0, 1.0);
            if frame.len() > 1 {
                frame[1] = (right * 0.7 * gain).clamp(-1.0, 1.0);
            }
        }
    }

    /// Downmix a capture buffer (already mono) and resample to frames.
    pub fn encode_capture(resampler: &mut CaptureResampler, mono: &[f32]) -> Vec<VoiceFrame> {
        resampler.push(mono)
    }

    pub fn drop_stale(&mut self, now: Instant) {
        self.remotes
            .retain(|_, remote| now.duration_since(remote.last_packet) < STALE_PEER);
    }
}

/// Push-to-talk gate shared between input and the voice thread.
#[derive(Debug, Clone, Copy, Default)]
pub struct TalkGate {
    pub transmitting: bool,
    pub ptt_enabled: bool,
    pub open_mic: bool,
}

impl TalkGate {
    pub fn should_send(&self) -> bool {
        self.ptt_enabled && (self.transmitting || self.open_mic)
    }
}

/// Mix mono input channels down to a single microphone signal.
pub fn downmix_to_mono(data: &[f32], channels: usize) -> Vec<f32> {
    let channels = channels.max(1);
    data.chunks(channels)
        .map(|frame| frame.iter().copied().sum::<f32>() / channels as f32)
        .collect()
}

/// Simple RMS level used by the speaking indicator and mic meter.
pub fn rms_level(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|s| s * s).sum();
    (sum / samples.len() as f32).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampler_produces_twenty_millisecond_frames() {
        let mut resampler = CaptureResampler::new(48_000);
        let mut frames = Vec::new();
        for _ in 0..10 {
            let chunk: Vec<f32> = (0..480).map(|i| (i as f32 / 480.0).sin() * 0.5).collect();
            frames.extend(resampler.push(&chunk));
        }
        assert!(!frames.is_empty());
        for frame in &frames {
            assert_eq!(frame.len(), FRAME_SAMPLES);
        }
        // 4800 input samples at 48 kHz == 100 ms == 5 frames of 20 ms.
        assert!((4..=6).contains(&frames.len()), "got {} frames", frames.len());
    }

    #[test]
    fn jitter_buffer_is_bounded() {
        let mut remote = RemoteVoice::default();
        for _ in 0..40 {
            remote.push_frame(&vec![1000; FRAME_SAMPLES]);
        }
        assert!(remote.queued_samples() <= MAX_JITTER_SAMPLES);
        assert!(remote.samples_dropped > 0);
    }

    #[test]
    fn mixer_pans_remote_voice_by_direction() {
        let mut mixer = VoiceMixer::new();
        mixer.set_listener(Vec3::ZERO, 0.0);
        // Peer 2 m to the player's right (yaw 0 -> right is +X).
        mixer.set_peer_position(1, Vec3::new(2.0, 0.0, 0.0));
        for _ in 0..20 {
            mixer.receive(1, &vec![12_000; FRAME_SAMPLES]);
        }
        let mut out = vec![0.0f32; 512];
        mixer.fill_stereo(&mut out, 48_000);
        let right: f32 = out.chunks(2).map(|f| f[1]).sum();
        let left: f32 = out.chunks(2).map(|f| f[0]).sum();
        assert!(right > left, "right {right} should exceed left {left}");
    }

    #[test]
    fn talk_gate_requires_push_to_talk() {
        let gate = TalkGate {
            transmitting: false,
            ptt_enabled: true,
            open_mic: false,
        };
        assert!(!gate.should_send());
        let gate = TalkGate {
            transmitting: true,
            ptt_enabled: true,
            open_mic: false,
        };
        assert!(gate.should_send());
    }

    #[test]
    fn mono_downmix_and_rms() {
        let mono = downmix_to_mono(&[1.0, 0.0, 0.5, 0.5], 2);
        assert_eq!(mono, vec![0.5, 0.5]);
        assert!((rms_level(&[0.5, -0.5]) - 0.5).abs() < 1e-5);
    }
}
