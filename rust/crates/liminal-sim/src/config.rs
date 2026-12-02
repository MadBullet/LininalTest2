//! Runtime configuration + automatic CPU thread budgeting.
//!
//! The TypeScript build used `navigator.hardwareConcurrency` and reserved two
//! logical threads for the main loop (`src/utils/threading.ts`). On the desktop we
//! can read the real affinity mask via [`std::thread::available_parallelism`], and
//! we keep the same "reserve the main thread, cap the pool" policy.

use std::num::NonZeroUsize;

pub const DEFAULT_TCP_PORT: u16 = 45678;
pub const DEFAULT_SEED: u32 = 1337;
/// Hard ceiling for the chunk-building pool. Matches the reference
/// `DEFAULT_MAX_WORKERS`, but we compute it from real CPU count.
pub const MAX_CHUNK_WORKERS: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionMode {
    Offline,
    Host,
    Client,
}

impl SessionMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::Offline => "offline",
            Self::Host => "host",
            Self::Client => "client",
        }
    }
}

/// Result of the automatic thread detection pass.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ThreadBudget {
    /// Logical processors reported by the OS.
    pub detected_cpus: usize,
    /// Threads handed to the world-generation pool.
    pub chunk_workers: usize,
    /// Threads handed to the async network runtime (host/client only).
    pub net_workers: usize,
    /// Threads reserved for the render/main loop and audio device.
    pub reserved: usize,
}

impl ThreadBudget {
    /// Same policy as `getOptimalWorkerCount()` in `src/utils/threading.ts`:
    /// reserve two logical threads (main loop + audio) and cap the pool.
    pub fn detect() -> Self {
        let detected = std::thread::available_parallelism()
            .map(NonZeroUsize::get)
            .unwrap_or(4);
        Self::from_cpu_count(detected)
    }

    pub fn from_cpu_count(detected_cpus: usize) -> Self {
        let detected_cpus = detected_cpus.max(1);
        let reserved = if detected_cpus <= 2 {
            1
        } else {
            2.min(detected_cpus - 1)
        };
        let chunk_workers = detected_cpus
            .saturating_sub(reserved)
            .clamp(1, MAX_CHUNK_WORKERS);
        // Never starve the sim loop: leave at least one core for the game itself.
        let net_workers = (chunk_workers / 2).clamp(1, 4);
        Self {
            detected_cpus,
            chunk_workers,
            net_workers,
            reserved,
        }
    }

    pub fn summary(&self) -> String {
        format!(
            "{} logical CPUs -> {} chunk workers, {} net threads ({} reserved)",
            self.detected_cpus, self.chunk_workers, self.net_workers, self.reserved
        )
    }
}

impl Default for ThreadBudget {
    fn default() -> Self {
        Self::detect()
    }
}

#[derive(Debug, Clone)]
pub struct GameConfig {
    pub seed: u32,
    pub player_name: String,
    pub mode: SessionMode,
    pub connect_address: Option<String>,
    pub tcp_port: u16,
    pub udp_port: u16,
    pub render_distance: i32,
    pub threads: ThreadBudget,
    pub voice_enabled: bool,
    pub mouse_sensitivity: f32,
    pub fog_density: f32,
}

impl Default for GameConfig {
    fn default() -> Self {
        let tcp_port = DEFAULT_TCP_PORT;
        Self {
            seed: DEFAULT_SEED,
            player_name: "Reader".to_string(),
            mode: SessionMode::Offline,
            connect_address: None,
            tcp_port,
            udp_port: tcp_port.saturating_add(1),
            render_distance: 4,
            threads: ThreadBudget::detect(),
            voice_enabled: true,
            mouse_sensitivity: 0.0020,
            // `archive` palette from src/world/WorldThemes.ts
            fog_density: 0.0175,
        }
    }
}

impl GameConfig {
    pub fn with_override_threads(mut self, threads: usize) -> Self {
        self.threads = ThreadBudget::from_cpu_count(threads);
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_core_still_gets_one_worker() {
        let budget = ThreadBudget::from_cpu_count(1);
        assert_eq!(budget.chunk_workers, 1);
        assert_eq!(budget.net_workers, 1);
    }

    #[test]
    fn worker_count_scales_with_cores_and_is_capped() {
        assert_eq!(ThreadBudget::from_cpu_count(2).chunk_workers, 1);
        assert_eq!(ThreadBudget::from_cpu_count(4).chunk_workers, 2);
        assert_eq!(ThreadBudget::from_cpu_count(8).chunk_workers, 6);
        assert_eq!(ThreadBudget::from_cpu_count(32).chunk_workers, MAX_CHUNK_WORKERS);
        assert_eq!(ThreadBudget::from_cpu_count(128).chunk_workers, MAX_CHUNK_WORKERS);
    }

    #[test]
    fn net_threads_never_exceed_four() {
        for cpus in 1..64 {
            let budget = ThreadBudget::from_cpu_count(cpus);
            assert!(budget.net_workers >= 1 && budget.net_workers <= 4);
        }
    }

    #[test]
    fn detection_uses_real_hardware() {
        let budget = ThreadBudget::detect();
        assert!(budget.detected_cpus >= 1);
        assert!(budget.chunk_workers >= 1);
    }
}
