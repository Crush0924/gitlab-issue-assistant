use crate::models::DndConfig;
use chrono::{DateTime, Datelike, Local, NaiveTime};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DndDecision {
    Send,
    Mute,
    QueueDigest,
}

fn parse_hm(s: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(s.trim(), "%H:%M").ok()
}

pub fn is_in_scheduled_dnd(config: &DndConfig, now: DateTime<Local>) -> bool {
    if !config.enabled {
        return false;
    }
    let Some(start) = parse_hm(&config.start_time) else {
        return false;
    };
    let Some(end) = parse_hm(&config.end_time) else {
        return false;
    };

    let current_time = now.time();
    let weekday = now.weekday().number_from_monday() as u8; // 1..=7

    if start == end {
        return false;
    }

    if start < end {
        // Same-day window, e.g., 12:00 - 14:00
        config.days.contains(&weekday) && current_time >= start && current_time < end
    } else {
        // Overnight window, e.g., 22:00 - 09:00
        if current_time >= start {
            config.days.contains(&weekday)
        } else if current_time < end {
            // Early morning belongs to yesterday's schedule
            let yesterday = if weekday == 1 { 7 } else { weekday - 1 };
            config.days.contains(&yesterday)
        } else {
            false
        }
    }
}

pub fn is_in_dnd(
    config: &DndConfig,
    manual_dnd_until: Option<DateTime<Local>>,
    now: DateTime<Local>,
) -> bool {
    if let Some(until) = manual_dnd_until {
        if now < until {
            return true;
        }
    }
    is_in_scheduled_dnd(config, now)
}

pub fn evaluate_dnd_policy(config: &DndConfig, in_dnd: bool, event_type: &str) -> DndDecision {
    if !in_dnd {
        return DndDecision::Send;
    }
    match config.policy.as_str() {
        "allow_mentions" => {
            if event_type == "mention" {
                DndDecision::Send
            } else {
                DndDecision::Mute
            }
        }
        "digest_after" => DndDecision::QueueDigest,
        _ => DndDecision::Mute,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn overnight_dnd_window_works() {
        let cfg = DndConfig {
            enabled: true,
            start_time: "22:00".to_string(),
            end_time: "09:00".to_string(),
            days: vec![1, 2, 3, 4, 5], // Mon-Fri
            policy: "mute_all".to_string(),
        };

        // Monday 23:00 -> in DND
        let mon_night = Local.with_ymd_and_hms(2026, 12, 21, 23, 0, 0).unwrap();
        assert!(is_in_scheduled_dnd(&cfg, mon_night));

        // Tuesday 08:30 (belongs to Monday's overnight window) -> in DND
        let tue_morning = Local.with_ymd_and_hms(2026, 12, 22, 8, 30, 0).unwrap();
        assert!(is_in_scheduled_dnd(&cfg, tue_morning));

        // Tuesday 10:00 -> NOT in DND
        let tue_day = Local.with_ymd_and_hms(2026, 12, 22, 10, 0, 0).unwrap();
        assert!(!is_in_scheduled_dnd(&cfg, tue_day));

        // Sunday 23:00 (not in Mon-Fri) -> NOT in DND
        let sun_night = Local.with_ymd_and_hms(2026, 12, 20, 23, 0, 0).unwrap();
        assert!(!is_in_scheduled_dnd(&cfg, sun_night));
    }

    #[test]
    fn dnd_policies_behave_as_expected() {
        let mut cfg = DndConfig::default();
        cfg.policy = "allow_mentions".to_string();
        assert_eq!(evaluate_dnd_policy(&cfg, true, "mention"), DndDecision::Send);
        assert_eq!(evaluate_dnd_policy(&cfg, true, "comment"), DndDecision::Mute);

        cfg.policy = "digest_after".to_string();
        assert_eq!(evaluate_dnd_policy(&cfg, true, "mention"), DndDecision::QueueDigest);
        assert_eq!(evaluate_dnd_policy(&cfg, false, "mention"), DndDecision::Send);
    }
}
