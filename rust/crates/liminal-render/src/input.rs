//! Keyboard/mouse mapping.
//!
//! Mirrors the reference bindings from `PlayerController.bindInputs`:
//! `WASD`/arrows move, `Shift` sprints, `Space` jumps (hold = upward springboard),
//! `Ctrl`/`C` crouch, slide and landing roll, `E` forward springboard, `Q`
//! wallrun quickturn, `F` flashlight, `V` push-to-talk, `R` return to entrance.
//!
//! The mapping is expressed with our own `Key` enum so it is testable without a
//! window; `bevy_app` translates Bevy key codes into `Key`.

use liminal_sim::parkour::PlayerInput;
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[allow(missing_docs)] // key names are self-describing
pub enum Key {
    W,
    A,
    S,
    D,
    Up,
    Down,
    Left,
    Right,
    Shift,
    Space,
    Ctrl,
    C,
    E,
    Q,
    F,
    V,
    R,
    Escape,
}

#[derive(Debug, Clone, Default)]
pub struct InputState {
    pressed: HashSet<Key>,
    pressed_this_frame: HashSet<Key>,
    pub mouse_delta: (f32, f32),
    pub sensitivity: f32,
    pub jump_pressed: bool,
    pub crouch_pressed: bool,
    pub quickturn_pressed: bool,
    pub flashlight_toggle: bool,
    pub return_to_entrance: bool,
    pub escape_pressed: bool,
}

impl InputState {
    pub fn new(sensitivity: f32) -> Self {
        Self {
            sensitivity,
            ..Default::default()
        }
    }

    pub fn press(&mut self, key: Key) {
        if self.pressed.insert(key) {
            self.pressed_this_frame.insert(key);
            match key {
                Key::Space => self.jump_pressed = true,
                Key::Ctrl | Key::C => self.crouch_pressed = true,
                Key::Q => self.quickturn_pressed = true,
                Key::F => self.flashlight_toggle = true,
                Key::R => self.return_to_entrance = true,
                Key::Escape => self.escape_pressed = true,
                _ => {}
            }
        }
    }

    pub fn release(&mut self, key: Key) {
        self.pressed.remove(&key);
    }

    pub fn held(&self, key: Key) -> bool {
        self.pressed.contains(&key)
    }

    pub fn add_mouse(&mut self, dx: f32, dy: f32) {
        self.mouse_delta.0 += dx;
        self.mouse_delta.1 += dy;
    }

    /// Build this frame's `PlayerInput` (does not clear one-shot flags).
    pub fn to_player_input(&self) -> PlayerInput {
        let forward = (self.held(Key::W) || self.held(Key::Up)) as i32 as f32
            - (self.held(Key::S) || self.held(Key::Down)) as i32 as f32;
        let strafe = (self.held(Key::D) || self.held(Key::Right)) as i32 as f32
            - (self.held(Key::A) || self.held(Key::Left)) as i32 as f32;
        PlayerInput {
            forward,
            strafe,
            sprint: self.held(Key::Shift),
            crouch_held: self.held(Key::Ctrl) || self.held(Key::C),
            crouch_pressed: self.crouch_pressed,
            jump_held: self.held(Key::Space),
            jump_pressed: self.jump_pressed,
            use_held: self.held(Key::E),
            quickturn_pressed: self.quickturn_pressed,
            talk: self.held(Key::V),
            flashlight_toggle: self.flashlight_toggle,
            return_to_entrance: self.return_to_entrance,
        }
    }

    /// Look delta in radians, already scaled by the mouse sensitivity.
    pub fn look_delta(&self) -> (f32, f32) {
        (
            -self.mouse_delta.0 * self.sensitivity,
            -self.mouse_delta.1 * self.sensitivity,
        )
    }

    /// Call at the end of the frame: clears one-shot state and mouse delta.
    pub fn end_frame(&mut self) {
        self.pressed_this_frame.clear();
        self.mouse_delta = (0.0, 0.0);
        self.jump_pressed = false;
        self.crouch_pressed = false;
        self.quickturn_pressed = false;
        self.flashlight_toggle = false;
        self.return_to_entrance = false;
        self.escape_pressed = false;
    }

    /// Number of keys currently held (used by the debug HUD).
    pub fn held_count(&self) -> usize {
        self.pressed.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wasd_maps_to_axes() {
        let mut input = InputState::new(0.002);
        input.press(Key::W);
        input.press(Key::D);
        let state = input.to_player_input();
        assert_eq!(state.forward, 1.0);
        assert_eq!(state.strafe, 1.0);
        // Releasing W while holding S gives full reverse.
        input.release(Key::W);
        input.press(Key::S);
        assert_eq!(input.to_player_input().forward, -1.0);
        // Pressing W too cancels the pair out.
        input.press(Key::W);
        assert_eq!(input.to_player_input().forward, 0.0);
    }

    #[test]
    fn arrows_are_aliases() {
        let mut input = InputState::new(0.002);
        input.press(Key::Up);
        input.press(Key::Left);
        let state = input.to_player_input();
        assert_eq!(state.forward, 1.0);
        assert_eq!(state.strafe, -1.0);
    }

    #[test]
    fn hold_and_press_are_distinguished() {
        let mut input = InputState::new(0.002);
        input.press(Key::Space);
        assert!(input.to_player_input().jump_pressed);
        assert!(input.to_player_input().jump_held);
        input.end_frame();
        let state = input.to_player_input();
        assert!(!state.jump_pressed, "one-shot must clear");
        assert!(state.jump_held, "hold must persist");
        input.release(Key::Space);
        assert!(!input.to_player_input().jump_held);
    }

    #[test]
    fn crouch_ctrl_and_c_both_work() {
        for key in [Key::Ctrl, Key::C] {
            let mut input = InputState::new(0.002);
            input.press(key);
            let state = input.to_player_input();
            assert!(state.crouch_held && state.crouch_pressed);
        }
    }

    #[test]
    fn mouse_delta_is_scaled_and_inverted() {
        let mut input = InputState::new(0.002);
        input.add_mouse(100.0, 50.0);
        let (yaw, pitch) = input.look_delta();
        assert!((yaw + 0.2).abs() < 1e-5);
        assert!((pitch + 0.1).abs() < 1e-5);
        input.end_frame();
        assert_eq!(input.look_delta(), (0.0, 0.0));
    }

    #[test]
    fn action_keys_raise_one_shot_flags() {
        let mut input = InputState::new(0.002);
        input.press(Key::Q);
        input.press(Key::F);
        input.press(Key::R);
        input.press(Key::Escape);
        assert!(input.quickturn_pressed);
        assert!(input.flashlight_toggle);
        assert!(input.return_to_entrance);
        assert!(input.escape_pressed);
        input.end_frame();
        assert!(!input.quickturn_pressed);
    }

    #[test]
    fn push_to_talk_maps_to_talk() {
        let mut input = InputState::new(0.002);
        input.press(Key::V);
        assert!(input.to_player_input().talk);
    }
}
