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
    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
        Err(_) => AppConfig::default(),
    }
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
