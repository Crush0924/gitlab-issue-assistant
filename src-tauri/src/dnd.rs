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

/// Positive schedule semantics ("allow_window"):
/// - `config.days`: weekdays allowed to receive notifications; unchecked days are all-day DND.
/// - `config.start_time` .. `config.end_time`: daily time window allowed to receive notifications.
/// Returns `true` when currently in Do Not Disturb (outside allowed days/hours).
pub fn is_in_scheduled_dnd(config: &DndConfig, now: DateTime<Local>) -> bool {
    if !config.enabled {
        return false;
    }

    let weekday = now.weekday().number_from_monday() as u8; // 1 = Mon .. 7 = Sun
    if !config.days.contains(&weekday) {
        // Unchecked weekday -> all-day Do Not Disturb
        return true;
    }

    let Some(start) = parse_hm(&config.start_time) else {
        return false;
    };
    let Some(end) = parse_hm(&config.end_time) else {
        return false;
    };

    if start == end {
        // Same start/end on a checked day means allowed all day
        return false;
    }

    let current_time = now.time();
    let is_allowed_time = if start < end {
        // Normal daytime window, e.g., 09:00 - 20:00
        current_time >= start && current_time < end
    } else {
        // Night-shift allowed window, e.g., 22:00 - 06:00
        current_time >= start || current_time < end
    };

    !is_allowed_time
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
    fn allow_window_and_weekend_all_day_dnd_work() {
        let cfg = DndConfig {
            enabled: true,
            mode: "allow_window".to_string(),
            start_time: "09:00".to_string(),
            end_time: "20:00".to_string(),
            days: vec![1, 2, 3, 4, 5], // Mon-Fri allowed; Sat/Sun all-day DND
            policy: "mute_all".to_string(),
        };

        // Monday 10:30 -> allowed (NOT in DND)
        let mon_work = Local.with_ymd_and_hms(2026, 12, 21, 10, 30, 0).unwrap();
        assert!(!is_in_scheduled_dnd(&cfg, mon_work));

        // Monday 21:00 -> after work (in DND)
        let mon_night = Local.with_ymd_and_hms(2026, 12, 21, 21, 0, 0).unwrap();
        assert!(is_in_scheduled_dnd(&cfg, mon_night));

        // Tuesday 08:30 -> before work (in DND)
        let tue_early = Local.with_ymd_and_hms(2026, 12, 22, 8, 30, 0).unwrap();
        assert!(is_in_scheduled_dnd(&cfg, tue_early));

        // Saturday 14:00 -> weekend unchecked (all-day DND!)
        let sat_afternoon = Local.with_ymd_and_hms(2026, 12, 26, 14, 0, 0).unwrap();
        assert!(is_in_scheduled_dnd(&cfg, sat_afternoon));

        // Sunday 10:00 -> weekend unchecked (all-day DND!)
        let sun_morning = Local.with_ymd_and_hms(2026, 12, 20, 10, 0, 0).unwrap();
        assert!(is_in_scheduled_dnd(&cfg, sun_morning));
    }

    #[test]
    fn dnd_policies_behave_as_expected() {
        let mut cfg = DndConfig::default();
        cfg.policy = "allow_mentions".to_string();
        assert_eq!(evaluate_dnd_policy(&cfg, true, "mention"), DndDecision::Send);
        assert_eq!(evaluate_dnd_policy(&cfg, true, "comment"), DndDecision::Mute);

        cfg.policy = "digest_after".to_string();
        assert_eq!(
            evaluate_dnd_policy(&cfg, true, "mention"),
            DndDecision::QueueDigest
        );
        assert_eq!(
            evaluate_dnd_policy(&cfg, false, "mention"),
            DndDecision::Send
        );
    }
}
