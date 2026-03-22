use dirs::config_dir;
use log::{error, info, warn};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MousePosition {
    x_norm: f64,
    y_norm: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct ControlModifierState {
    alt: bool,
    ctrl: bool,
    meta: bool,
    shift: bool,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
#[allow(dead_code)]
enum ControlInputEvent {
    MouseMove {
        position: MousePosition,
        modifiers: ControlModifierState,
    },
    MouseDown {
        button: u8,
        position: MousePosition,
        modifiers: ControlModifierState,
    },
    MouseUp {
        button: u8,
        position: MousePosition,
        modifiers: ControlModifierState,
    },
    Click {
        button: u8,
        position: MousePosition,
        modifiers: ControlModifierState,
    },
    Wheel {
        position: MousePosition,
        delta_x: f64,
        delta_y: f64,
        delta_mode: i32,
        modifiers: ControlModifierState,
    },
    KeyDown {
        code: String,
        key: String,
        repeat: bool,
        modifiers: ControlModifierState,
    },
    KeyUp {
        code: String,
        key: String,
        repeat: bool,
        modifiers: ControlModifierState,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct CaptureTargetHint {
    kind: String,
    source_id: Option<String>,
    display_id: Option<String>,
    display_label: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    display_surface: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct CaptureSourceHint {
    id: String,
    is_real_capture: bool,
    coordinate_mapping: Option<String>,
    target: Option<CaptureTargetHint>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowsDisplayInfo {
    id: String,
    label: String,
    left: i32,
    top: i32,
    width: i32,
    height: i32,
    is_primary: bool,
}

#[tauri::command]
fn is_windows_input_injection_available() -> bool {
    info!("[relaydesk] is_windows_input_injection_available called");
    cfg!(target_os = "windows")
}

#[tauri::command]
fn inject_control_input(
    event: ControlInputEvent,
    capture_source: Option<CaptureSourceHint>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let result = windows_injection::inject_event(event, capture_source.as_ref());
        if let Err(ref e) = result {
            warn!("[relaydesk] inject_control_input failed: {}", e);
        }
        result
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = event;
        let _ = capture_source;
        Err("Windows input injection is unavailable on this platform".to_string())
    }
}

#[tauri::command]
fn list_windows_displays() -> Result<Vec<WindowsDisplayInfo>, String> {
    #[cfg(target_os = "windows")]
    {
        let result = windows_injection::list_windows_displays();
        match &result {
            Ok(displays) => info!(
                "[relaydesk] list_windows_displays: {} display(s) found",
                displays.len()
            ),
            Err(e) => error!("[relaydesk] list_windows_displays failed: {}", e),
        }
        result
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("Windows display enumeration is unavailable on this platform".to_string())
    }
}

#[tauri::command]
fn read_clipboard_text() -> Result<Option<String>, String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    match clipboard.get_text() {
        Ok(text) => Ok(Some(text)),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
fn write_clipboard_text(text: String) -> Result<(), String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    clipboard.set_text(text).map_err(|e| e.to_string())
}

#[cfg(target_os = "windows")]
mod windows_injection {
    use super::{CaptureSourceHint, ControlInputEvent, MousePosition, WindowsDisplayInfo};
    use windows_sys::Win32::Foundation::{BOOL, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        keybd_event, mouse_event, KEYEVENTF_KEYUP, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
        MOUSEEVENTF_WHEEL, VK_ADD, VK_BACK, VK_CONTROL, VK_DECIMAL, VK_DELETE, VK_DIVIDE, VK_DOWN,
        VK_END, VK_ESCAPE, VK_F1, VK_F10, VK_F11, VK_F12, VK_F2, VK_F3, VK_F4, VK_F5, VK_F6, VK_F7,
        VK_F8, VK_F9, VK_HOME, VK_LEFT, VK_LWIN, VK_MENU, VK_MULTIPLY, VK_NEXT, VK_NUMPAD0,
        VK_NUMPAD1, VK_NUMPAD2, VK_NUMPAD3, VK_NUMPAD4, VK_NUMPAD5, VK_NUMPAD6, VK_NUMPAD7,
        VK_NUMPAD8, VK_NUMPAD9, VK_OEM_1, VK_OEM_2, VK_OEM_3, VK_OEM_4, VK_OEM_5, VK_OEM_6,
        VK_OEM_7, VK_OEM_COMMA, VK_OEM_MINUS, VK_OEM_PERIOD, VK_OEM_PLUS, VK_PRIOR, VK_RETURN,
        VK_RIGHT, VK_RWIN, VK_SHIFT, VK_SPACE, VK_SUBTRACT, VK_TAB, VK_UP,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetCursorPos, MONITORINFOF_PRIMARY};

    #[derive(Clone)]
    struct DisplayRect {
        id: String,
        label: String,
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
        is_primary: bool,
    }

    impl DisplayRect {
        fn width(&self) -> i32 {
            self.right - self.left
        }

        fn height(&self) -> i32 {
            self.bottom - self.top
        }
    }

    pub fn list_windows_displays() -> Result<Vec<WindowsDisplayInfo>, String> {
        let displays = enumerate_displays()?;
        Ok(displays
            .into_iter()
            .map(|display| {
                let width = display.width();
                let height = display.height();
                WindowsDisplayInfo {
                    id: display.id,
                    label: display.label,
                    left: display.left,
                    top: display.top,
                    width,
                    height,
                    is_primary: display.is_primary,
                }
            })
            .collect())
    }

    pub fn inject_event(
        event: ControlInputEvent,
        capture_source: Option<&CaptureSourceHint>,
    ) -> Result<(), String> {
        match event {
            ControlInputEvent::MouseMove { position, .. } => {
                let (x, y) = to_screen_coordinates(&position, capture_source)?;
                unsafe {
                    // SAFETY: Coordinates are clamped to valid screen bounds.
                    SetCursorPos(x, y);
                }
                Ok(())
            }
            ControlInputEvent::MouseDown {
                button, position, ..
            } => {
                let (x, y) = to_screen_coordinates(&position, capture_source)?;
                log::info!("[relaydesk] mouse_down btn={} at ({},{})", button, x, y);
                move_cursor(x, y);
                mouse_button_event(button, true)
            }
            ControlInputEvent::MouseUp {
                button, position, ..
            } => {
                let (x, y) = to_screen_coordinates(&position, capture_source)?;
                log::info!("[relaydesk] mouse_up btn={} at ({},{})", button, x, y);
                move_cursor(x, y);
                mouse_button_event(button, false)
            }
            ControlInputEvent::Click {
                button, position, ..
            } => {
                let (x, y) = to_screen_coordinates(&position, capture_source)?;
                log::info!("[relaydesk] click btn={} at ({},{})", button, x, y);
                move_cursor(x, y);
                mouse_button_event(button, true)?;
                mouse_button_event(button, false)
            }
            ControlInputEvent::Wheel {
                position,
                delta_y,
                delta_mode,
                ..
            } => {
                let (x, y) = to_screen_coordinates(&position, capture_source)?;
                move_cursor(x, y);
                let amount = normalize_wheel_delta(delta_y, delta_mode);
                log::info!("[relaydesk] wheel delta={} at ({},{})", amount, x, y);
                unsafe {
                    // SAFETY: Calling Win32 mouse_event with a bounded wheel delta.
                    mouse_event(MOUSEEVENTF_WHEEL, 0, 0, amount, 0);
                }
                Ok(())
            }
            ControlInputEvent::KeyDown { code, key, .. } => {
                match key_to_vk(&code, &key) {
                    Ok(vk) => {
                        log::info!("[relaydesk] key_down code='{}' vk=0x{:02X}", code, vk);
                        unsafe {
                            // SAFETY: Virtual key code is validated by key_to_vk.
                            keybd_event(vk as u8, 0, 0, 0);
                        }
                    }
                    Err(_) => {
                        // Key not mapped — skip silently rather than failing the invoke.
                        log::warn!(
                            "[relaydesk] key_down: unsupported code='{}' key='{}', skipping",
                            code,
                            key
                        );
                    }
                }
                Ok(())
            }
            ControlInputEvent::KeyUp { code, key, .. } => {
                match key_to_vk(&code, &key) {
                    Ok(vk) => {
                        log::info!("[relaydesk] key_up code='{}' vk=0x{:02X}", code, vk);
                        unsafe {
                            // SAFETY: Virtual key code is validated by key_to_vk.
                            keybd_event(vk as u8, 0, KEYEVENTF_KEYUP, 0);
                        }
                    }
                    Err(_) => {
                        log::warn!(
                            "[relaydesk] key_up: unsupported code='{}' key='{}', skipping",
                            code,
                            key
                        );
                    }
                }
                Ok(())
            }
        }
    }

    fn move_cursor(x: i32, y: i32) {
        unsafe {
            // SAFETY: Coordinates are clamped to valid screen bounds before this call.
            SetCursorPos(x, y);
        }
    }

    fn to_screen_coordinates(
        position: &MousePosition,
        capture_source: Option<&CaptureSourceHint>,
    ) -> Result<(i32, i32), String> {
        let monitor = resolve_target_display(capture_source)?;
        let width = monitor.width();
        let height = monitor.height();
        if width <= 0 || height <= 0 {
            return Err("Could not resolve selected monitor dimensions".to_string());
        }
        let x_norm = position.x_norm.clamp(0.0, 1.0);
        let y_norm = position.y_norm.clamp(0.0, 1.0);
        let x = monitor.left + (x_norm * f64::from(width - 1)).round() as i32;
        let y = monitor.top + (y_norm * f64::from(height - 1)).round() as i32;
        Ok((x, y))
    }

    fn resolve_target_display(
        capture_source: Option<&CaptureSourceHint>,
    ) -> Result<DisplayRect, String> {
        let monitors = enumerate_displays()?;
        let primary = monitors
            .iter()
            .cloned()
            .find(|item| item.is_primary)
            .or_else(|| monitors.first().cloned())
            .ok_or_else(|| "Could not enumerate Windows displays".to_string())?;

        if let Some(source) = capture_source {
            if !source.is_real_capture {
                log::info!(
                    "[relaydesk] resolve_target_display: synthetic source → primary ({})",
                    primary.label
                );
                return Ok(primary);
            }
            if let Some(target) = &source.target {
                if let Some(display_id) = &target.display_id {
                    if let Some(exact) = monitors
                        .iter()
                        .cloned()
                        .find(|display| &display.id == display_id)
                    {
                        log::info!(
                            "[relaydesk] resolve_target_display: exact match → {}",
                            exact.label
                        );
                        return Ok(exact);
                    }
                }
                if target.kind == "display" {
                    if let (Some(width), Some(height)) = (target.width, target.height) {
                        let width_i32 = width as i32;
                        let height_i32 = height as i32;
                        let matches: Vec<DisplayRect> = monitors
                            .iter()
                            .cloned()
                            .filter(|display| {
                                display.width() == width_i32 && display.height() == height_i32
                            })
                            .collect();
                        if matches.len() == 1 {
                            log::info!(
                                "[relaydesk] resolve_target_display: resolution match {}x{} → {}",
                                width_i32,
                                height_i32,
                                matches[0].label
                            );
                            return Ok(matches[0].clone());
                        }
                        if matches.len() > 1 {
                            log::warn!("[relaydesk] resolve_target_display: {} displays match {}x{}, falling back to primary", matches.len(), width_i32, height_i32);
                        }
                    }
                }
            }
        }

        log::info!(
            "[relaydesk] resolve_target_display: fallback → primary ({})",
            primary.label
        );
        Ok(primary)
    }

    fn enumerate_displays() -> Result<Vec<DisplayRect>, String> {
        unsafe extern "system" fn enum_monitor_proc(
            monitor: HMONITOR,
            _hdc: HDC,
            _rect: *mut RECT,
            user_data: LPARAM,
        ) -> BOOL {
            let displays = &mut *(user_data as *mut Vec<DisplayRect>);
            let mut info: MONITORINFOEXW = unsafe { std::mem::zeroed() };
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            let ok =
                unsafe { GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut _) };
            if ok != 0 {
                let raw_name = &info.szDevice;
                let end = raw_name
                    .iter()
                    .position(|value| *value == 0)
                    .unwrap_or(raw_name.len());
                let id = String::from_utf16_lossy(&raw_name[..end]);
                let display_index = displays.len() + 1;
                let is_primary = (info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0;
                log::info!(
                    "[relaydesk] monitor[{}]: id='{}' rect=({},{},{},{}) primary={}",
                    display_index,
                    id,
                    info.monitorInfo.rcMonitor.left,
                    info.monitorInfo.rcMonitor.top,
                    info.monitorInfo.rcMonitor.right,
                    info.monitorInfo.rcMonitor.bottom,
                    is_primary
                );
                displays.push(DisplayRect {
                    id,
                    label: format!("Display {}", display_index),
                    left: info.monitorInfo.rcMonitor.left,
                    top: info.monitorInfo.rcMonitor.top,
                    right: info.monitorInfo.rcMonitor.right,
                    bottom: info.monitorInfo.rcMonitor.bottom,
                    is_primary,
                });
            }
            1
        }

        let mut displays: Vec<DisplayRect> = Vec::new();
        let result = unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                Some(enum_monitor_proc),
                &mut displays as *mut Vec<DisplayRect> as isize,
            )
        };

        if result == 0 {
            return Err("EnumDisplayMonitors failed".to_string());
        }
        Ok(displays)
    }

    fn mouse_button_event(button: u8, down: bool) -> Result<(), String> {
        let flag = match (button, down) {
            (0, true) => MOUSEEVENTF_LEFTDOWN,
            (0, false) => MOUSEEVENTF_LEFTUP,
            (1, true) => MOUSEEVENTF_MIDDLEDOWN,
            (1, false) => MOUSEEVENTF_MIDDLEUP,
            (2, true) => MOUSEEVENTF_RIGHTDOWN,
            (2, false) => MOUSEEVENTF_RIGHTUP,
            _ => return Err(format!("Unsupported mouse button: {}", button)),
        };
        unsafe {
            // SAFETY: Mouse event flags are chosen from Win32 constants.
            mouse_event(flag, 0, 0, 0, 0);
        }
        Ok(())
    }

    fn normalize_wheel_delta(delta_y: f64, delta_mode: i32) -> i32 {
        // Browser wheel units: 0=pixel, 1=line, 2=page. Convert to Win32 ticks.
        let scaled = match delta_mode {
            1 => (delta_y * 120.0).round() as i32,
            2 => (delta_y * 360.0).round() as i32,
            _ => (delta_y * 8.0).round() as i32,
        };
        if scaled == 0 {
            return 0;
        }
        scaled.clamp(-2400, 2400)
    }

    fn key_to_vk(code: &str, key: &str) -> Result<u16, String> {
        if let Some(letter) = code.strip_prefix("Key") {
            if letter.len() == 1 {
                let ch = letter.chars().next().unwrap_or('A').to_ascii_uppercase();
                if ch.is_ascii_uppercase() {
                    return Ok(ch as u16);
                }
            }
        }

        if let Some(digit) = code.strip_prefix("Digit") {
            if digit.len() == 1 {
                let ch = digit.chars().next().unwrap_or('0');
                if ch.is_ascii_digit() {
                    return Ok(ch as u16);
                }
            }
        }

        let vk = match code {
            "Space" => VK_SPACE,
            "Enter" => VK_RETURN,
            "Escape" => VK_ESCAPE,
            "Tab" => VK_TAB,
            "Backspace" => VK_BACK,
            "Backquote" => VK_OEM_3,
            "Minus" => VK_OEM_MINUS,
            "Equal" => VK_OEM_PLUS,
            "BracketLeft" => VK_OEM_4,
            "BracketRight" => VK_OEM_6,
            "Backslash" => VK_OEM_5,
            "Semicolon" => VK_OEM_1,
            "Quote" => VK_OEM_7,
            "Comma" => VK_OEM_COMMA,
            "Period" => VK_OEM_PERIOD,
            "Slash" => VK_OEM_2,
            "ArrowLeft" => VK_LEFT,
            "ArrowRight" => VK_RIGHT,
            "ArrowUp" => VK_UP,
            "ArrowDown" => VK_DOWN,
            "Delete" => VK_DELETE,
            "Home" => VK_HOME,
            "End" => VK_END,
            "PageUp" => VK_PRIOR,
            "PageDown" => VK_NEXT,
            "ShiftLeft" | "ShiftRight" => VK_SHIFT,
            "ControlLeft" | "ControlRight" => VK_CONTROL,
            "AltLeft" | "AltRight" => VK_MENU,
            "MetaLeft" => VK_LWIN,
            "MetaRight" => VK_RWIN,
            "Numpad0" => VK_NUMPAD0,
            "Numpad1" => VK_NUMPAD1,
            "Numpad2" => VK_NUMPAD2,
            "Numpad3" => VK_NUMPAD3,
            "Numpad4" => VK_NUMPAD4,
            "Numpad5" => VK_NUMPAD5,
            "Numpad6" => VK_NUMPAD6,
            "Numpad7" => VK_NUMPAD7,
            "Numpad8" => VK_NUMPAD8,
            "Numpad9" => VK_NUMPAD9,
            "NumpadDecimal" => VK_DECIMAL,
            "NumpadAdd" => VK_ADD,
            "NumpadSubtract" => VK_SUBTRACT,
            "NumpadMultiply" => VK_MULTIPLY,
            "NumpadDivide" => VK_DIVIDE,
            "F1" => VK_F1,
            "F2" => VK_F2,
            "F3" => VK_F3,
            "F4" => VK_F4,
            "F5" => VK_F5,
            "F6" => VK_F6,
            "F7" => VK_F7,
            "F8" => VK_F8,
            "F9" => VK_F9,
            "F10" => VK_F10,
            "F11" => VK_F11,
            "F12" => VK_F12,
            _ => 0,
        };

        if vk != 0 {
            return Ok(vk as u16);
        }

        if key.len() == 1 {
            let ch = key.chars().next().unwrap_or(' ').to_ascii_uppercase();
            if ch.is_ascii_alphanumeric() {
                return Ok(ch as u16);
            }
        }

        Err(format!("Unsupported key: code='{}' key='{}'", code, key))
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
#[serde(default)]
pub struct AppSettings {
    pub display_name: String,
    pub device_id: Option<String>,
    pub device_name: Option<String>,
    pub mode: String,
    pub make_available_for_remote_access: bool,
    pub require_approval_for_sessions: bool,
    pub allow_remote_control: bool,
    pub allow_clipboard_sync: bool,
    pub allow_file_transfer: bool,
    pub broker_url: String,
    pub turn_enabled: bool,
    pub turn_urls: String,
    pub turn_username: String,
    pub turn_credential: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            display_name: "RelayDesk User".to_string(),
            device_id: None,
            device_name: None,
            mode: "viewer".to_string(),
            make_available_for_remote_access: false,
            require_approval_for_sessions: true,
            allow_remote_control: false,
            allow_clipboard_sync: false,
            allow_file_transfer: false,
            broker_url: "http://localhost:8787".to_string(),
            turn_enabled: false,
            turn_urls: "".to_string(),
            turn_username: "".to_string(),
            turn_credential: "".to_string(),
        }
    }
}

fn settings_path() -> PathBuf {
    let base = config_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("relaydesk");
    let _ = fs::create_dir_all(&dir);
    dir.join("settings.json")
}

fn log_dir() -> PathBuf {
    let base = config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("relaydesk").join("logs")
}

#[tauri::command]
fn get_device_name() -> String {
    whoami::fallible::devicename().unwrap_or_else(|_| "Unknown device".to_string())
}

#[tauri::command]
fn load_settings() -> AppSettings {
    let path = settings_path();
    if !path.exists() {
        info!("[relaydesk] load_settings: no settings file, using defaults");
        return AppSettings::default();
    }

    let content = fs::read_to_string(&path).unwrap_or_default();
    let result = serde_json::from_str(&content).unwrap_or_default();
    info!("[relaydesk] load_settings: loaded from {}", path.display());
    result
}

#[tauri::command]
fn save_settings(settings: AppSettings) -> Result<(), String> {
    let path = settings_path();
    let body = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(&path, body).map_err(|e| e.to_string())?;
    info!("[relaydesk] save_settings: written to {}", path.display());
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let log_dir = log_dir();
    let _ = fs::create_dir_all(&log_dir);
    let log_plugin = tauri_plugin_log::Builder::new()
        .level(log::LevelFilter::Info)
        .target(tauri_plugin_log::Target::new(
            tauri_plugin_log::TargetKind::Folder {
                path: log_dir,
                file_name: Some("relaydesk".to_string()),
            },
        ))
        .build();

    info!(
        "[relaydesk:test] APP_START version={} profile={} target_os={}",
        env!("CARGO_PKG_VERSION"),
        if cfg!(debug_assertions) {
            "debug"
        } else {
            "release"
        },
        std::env::consts::OS
    );

    tauri::Builder::default()
        .plugin(log_plugin)
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_device_name,
            load_settings,
            save_settings,
            is_windows_input_injection_available,
            inject_control_input,
            list_windows_displays,
            read_clipboard_text,
            write_clipboard_text
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
