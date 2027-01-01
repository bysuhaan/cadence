use std::collections::VecDeque;
use serde::Serialize;

const WINDOW_LEN: usize = 30; // ~60s rolling window at 2s sampling tick

#[derive(Serialize, Clone, Debug)]
pub struct NativeActivitySample {
    pub app_name: String,
    pub is_idle: bool,
    pub idle_seconds: u64,
    pub input_entropy_score: f32,
}

#[derive(Clone, Copy, Debug)]
struct CursorObservation {
    x: i32,
    y: i32,
    manhattan: i32,
    idle_seconds: u64,
}

#[derive(Default)]
pub struct InputEntropyTracker {
    pub last_cursor_x: i32,
    pub last_cursor_y: i32,
    pub initialized: bool,
    recent: VecDeque<CursorObservation>,
}

impl InputEntropyTracker {
    pub fn reset(&mut self) {
        self.recent.clear();
        self.initialized = false;
    }

    pub fn observe_cursor(&mut self, idle_seconds: u64, cur_x: i32, cur_y: i32) -> f32 {
        if !self.initialized {
            self.initialized = true;
            self.last_cursor_x = cur_x;
            self.last_cursor_y = cur_y;
            return if idle_seconds <= 2 { 0.85 } else { 0.65 };
        }

        let dx = (cur_x - self.last_cursor_x).abs();
        let dy = (cur_y - self.last_cursor_y).abs();
        let manhattan = dx + dy;
        self.last_cursor_x = cur_x;
        self.last_cursor_y = cur_y;

        if self.recent.len() >= WINDOW_LEN {
            self.recent.pop_front();
        }
        self.recent.push_back(CursorObservation {
            x: cur_x,
            y: cur_y,
            manhattan,
            idle_seconds,
        });

        // Only evaluate anti-jiggler over a full 60s window of active ticks
        if self.recent.len() == WINDOW_LEN {
            let mut min_x = i32::MAX;
            let mut max_x = i32::MIN;
            let mut min_y = i32::MAX;
            let mut max_y = i32::MIN;
            let mut micro_cursor_ticks = 0usize;
            let mut normal_travel_ticks = 0usize;
            let mut all_actively_reset = true;

            for obs in &self.recent {
                min_x = min_x.min(obs.x);
                max_x = max_x.max(obs.x);
                min_y = min_y.min(obs.y);
                max_y = max_y.max(obs.y);

                if obs.idle_seconds > 12 {
                    all_actively_reset = false;
                }
                if obs.manhattan > 0 && obs.manhattan <= 12 {
                    micro_cursor_ticks += 1;
                } else if obs.manhattan > 16 {
                    normal_travel_ticks += 1;
                }
            }

            let bbox_span = (max_x - min_x) + (max_y - min_y);

            // Signature of mechanical/software mouse jiggler:
            // - Continuous OS activity (never naturally idles)
            // - Repeated tiny cursor oscillations (20+ of last 30 ticks in <=12px steps)
            // - Zero real pointer travel (>16px) and tiny bounding box (<=24px total span)
            // NOTE: Keyboard-only typing & doc scrolling have manhattan == 0 -> micro_cursor_ticks stays low -> never flagged!
            if all_actively_reset
                && micro_cursor_ticks >= 20
                && normal_travel_ticks == 0
                && bbox_span <= 24
            {
                return 0.08;
            }
        }

        if idle_seconds <= 2 {
            if manhattan > 25 {
                0.92
            } else if manhattan == 0 {
                // Active keyboard/scroll without mouse motion (legitimate coding / Vim / reading)
                0.82
            } else {
                0.78
            }
        } else if idle_seconds <= 15 {
            0.62
        } else {
            0.42
        }
    }
}

#[cfg(target_os = "windows")]
pub fn sample_native_activity(
    idle_threshold_secs: u64,
    tracker: &mut InputEntropyTracker,
) -> NativeActivitySample {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, POINT};
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetForegroundWindow, GetWindowThreadProcessId,
    };

    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        let idle_seconds = if GetLastInputInfo(&mut lii).as_bool() {
            let now_ticks = GetTickCount();
            (now_ticks.saturating_sub(lii.dwTime) / 1000) as u64
        } else {
            0
        };

        let is_idle = idle_seconds >= idle_threshold_secs;
        if is_idle {
            tracker.reset();
            return NativeActivitySample {
                app_name: "Idle".into(),
                is_idle: true,
                idle_seconds,
                input_entropy_score: 0.0,
            };
        }

        // Cursor position stays in RAM inside `tracker` only; only scalar entropy leaves this module.
        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let entropy = tracker.observe_cursor(idle_seconds, pt.x, pt.y);

        // Privacy guarantee: only executable image filename is resolved; raw window titles are never read or stored.
        let hwnd = GetForegroundWindow();
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let mut app_name = String::from("DesktopApp");
        if pid > 0 {
            if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut path_buf = vec![0u16; 512];
                let mut size = path_buf.len() as u32;
                if QueryFullProcessImageNameW(
                    handle,
                    PROCESS_NAME_FORMAT(0),
                    PWSTR(path_buf.as_mut_ptr()),
                    &mut size,
                )
                .is_ok()
                {
                    let full = String::from_utf16_lossy(&path_buf[..size as usize]);
                    if let Some(file_name) = full.rsplit('\\').next() {
                        app_name = file_name.to_string();
                    }
                }
                let _ = CloseHandle(handle);
            }
        }

        NativeActivitySample {
            app_name,
            is_idle: false,
            idle_seconds,
            input_entropy_score: entropy,
        }
    }
}

#[cfg(target_os = "macos")]
pub fn sample_native_activity(
    idle_threshold_secs: u64,
    _tracker: &mut InputEntropyTracker,
) -> NativeActivitySample {
    use std::process::Command;
    let app_name = Command::new("osascript")
        .arg("-e")
        .arg("tell application \"System Events\" to get name of first application process whose frontmost is true")
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "MacApp".into());

    let _ = idle_threshold_secs;
    NativeActivitySample {
        app_name,
        is_idle: false,
        idle_seconds: 0,
        input_entropy_score: 0.75,
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn sample_native_activity(
    _idle_threshold_secs: u64,
    _tracker: &mut InputEntropyTracker,
) -> NativeActivitySample {
    NativeActivitySample {
        app_name: "LinuxDesktop".into(),
        is_idle: false,
        idle_seconds: 0,
        input_entropy_score: 0.7,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repetitive_micro_jiggler_triggers_low_entropy() {
        let mut tracker = InputEntropyTracker::default();
        let mut last_score = 1.0;
        for i in 0..32 {
            let x = if i % 2 == 0 { 500 } else { 503 };
            last_score = tracker.observe_cursor(1, x, 400);
        }
        assert!(last_score < 0.15, "expected jiggler detection <0.15, got {}", last_score);
    }

    #[test]
    fn legitimate_typing_without_mouse_motion_is_not_flagged() {
        let mut tracker = InputEntropyTracker::default();
        for i in 0..45 {
            // Keyboard active every 2s (idle_seconds == 0 or 1), cursor stationary at (640, 360)
            // Occasional tiny 2px palm nudge on trackpad every 12 ticks
            let x = if i % 12 == 0 { 642 } else { 640 };
            let score = tracker.observe_cursor(0, x, 360);
            assert!(
                score >= 0.75,
                "typing should remain productive entropy >=0.75, got {} at tick {}",
                score,
                i
            );
        }
    }

    #[test]
    fn reading_documentation_with_periodic_scroll_is_not_flagged() {
        let mut tracker = InputEntropyTracker::default();
        for i in 0..35 {
            let idle = (i % 6) as u64 * 2; // resets every ~10s on PageDown/scroll
            let score = tracker.observe_cursor(idle, 700, 500);
            assert!(score >= 0.5, "reading/scrolling should not flag jiggler: {}", score);
        }
    }

    #[test]
    fn normal_mouse_navigation_resets_jiggler_window() {
        let mut tracker = InputEntropyTracker::default();
        for i in 0..15 {
            let x = if i % 2 == 0 { 200 } else { 202 };
            let _ = tracker.observe_cursor(1, x, 200);
        }
        // Genuine pointer move >16px across screen
        let score = tracker.observe_cursor(0, 620, 480);
        assert!(score >= 0.85);
    }
}
