use crate::models::{AppConfig, PersistedState};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建应用数据目录: {e}"))?;
    Ok(dir)
}

pub fn load_config(app: &AppHandle) -> AppConfig {
    let Ok(dir) = data_dir(app) else {
        return AppConfig::default();
    };
    let path = dir.join("config.json");
    let mut cfg = match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str::<AppConfig>(&content).unwrap_or_default(),
        Err(_) => AppConfig::default(),
    };

    // Migrate legacy reverse DND config (e.g. 20:00-09:00) to positive allow_window (09:00-20:00)
    if cfg.dnd.mode.is_empty() {
        if cfg.dnd.start_time > cfg.dnd.end_time {
            std::mem::swap(&mut cfg.dnd.start_time, &mut cfg.dnd.end_time);
        }
        cfg.dnd.mode = "allow_window".to_string();
        let _ = save_config(app, &cfg);
    }

    cfg
}

pub fn save_config(app: &AppHandle, config: &AppConfig) -> Result<(), String> {
    let dir = data_dir(app)?;
    let path = dir.join("config.json");
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("序列化配置失败: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("写入配置文件失败: {e}"))?;
    Ok(())
}

pub fn load_state(app: &AppHandle) -> PersistedState {
    let Ok(dir) = data_dir(app) else {
        return PersistedState::default();
    };
    let path = dir.join("state.json");
    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => PersistedState::default(),
    }
}

pub fn save_state(app: &AppHandle, state: &PersistedState) -> Result<(), String> {
    let dir = data_dir(app)?;
    let path = dir.join("state.json");
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("序列化状态失败: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("写入状态文件失败: {e}"))?;
    Ok(())
}
