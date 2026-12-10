use crate::{
    auth::AuthManager,
    maps::safe_cover,
    osu::{BEATMAPS_PER_LOOKUP, BeatmapStats, OsuClient, OsuError, RankedResult, RoomEvents, RoomItem, RoomSummary},
    ranked::{self, RankedRules},
    ranked_watch::{completed_rounds, is_finished, saved_rules},
    settings::SettingsStore,
};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    cmp::Reverse,
    collections::HashMap,
    path::PathBuf,
    time::{Duration, Instant},
};
use tokio::{sync::Mutex, task::JoinSet};

const CACHE_FOR: Duration = Duration::from_secs(60);
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);
const PAGE_SIZE: usize = 20;
const MAX_PARALLEL_ROOMS: usize = 4;
// ponytail: the most osu! returns in one request; older rooms need its cursor if anyone plays more than this.
const MAX_ROOMS: &str = "250";
const DATE_PRECISION: usize = 19;

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum SiteStatus {
    Ok,
    NoKey,
    InvalidKey,
    Unavailable,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RankedSummary {
    rank: Option<i64>,
    rating: Option<i64>,
    plays: i64,
    first_placements: i64,
    provisional: bool,
    history: Vec<RankedResult>,
    // Cards for the rooms in history, so the chart can name opponents without waiting for the feed.
    rooms: Vec<RankedCard>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RankedPlayer {
    id: u64,
    username: String,
    rounds_won: u32,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RankedRound {
    round: usize,
    title: String,
    version: String,
    stars: f64,
    cover: Option<String>,
    scores: [i64; 2],
    winner: Option<usize>,
    damage: i64,
    multiplier: f64,
    life: [i64; 2],
    // Nobody played it: a player was not ready in time. The 100K timeout damage is not in the room data.
    skipped: bool,
    // Base map values without mods; None when the beatmap lookup failed.
    ar: Option<f64>,
    cs: Option<f64>,
    od: Option<f64>,
    hp: Option<f64>,
    bpm: Option<f64>,
}

// Players are always [me, opponent], so a side index means the same thing everywhere.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RankedCard {
    room_id: u64,
    // Played before the current damage rules: life is replayed with the frozen rules of that period.
    legacy_rules: bool,
    date: String,
    winner: Option<usize>,
    max_life: i64,
    players: [RankedPlayer; 2],
    rounds: Vec<RankedRound>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardData {
    site_status: SiteStatus,
    stats: Option<Value>,
    ranked: Option<RankedSummary>,
    supporter: Option<Supporter>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Supporter {
    donations: u32,
    total: f64,
    last_donated_at: String,
}

#[derive(Deserialize)]
struct SupporterReply {
    supporter: Option<Supporter>,
}

// A message from otmd.app, such as a proposed tournament being added. The site keeps them 30 days.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppNotification {
    id: u64,
    kind: String,
    acronym: String,
    name: String,
    // Announcements only; older site responses leave them out.
    #[serde(default)]
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    link: String,
    created_at: String,
    read_at: Option<String>,
}

#[derive(Deserialize)]
struct NotificationsReply {
    notifications: Vec<AppNotification>,
}

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedCursor {
    saved: Option<usize>,
    // None once osu! failed to list the rooms: later rooms would land below newer matches.
    ranked: Option<usize>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedPage {
    matches: Vec<Value>,
    ranked_matches: Vec<RankedCard>,
    next: Option<FeedCursor>,
}

const FIRST_PAGE: FeedCursor = FeedCursor { saved: Some(0), ranked: Some(0) };

struct Cached<T> {
    key: String,
    at: Instant,
    data: T,
}

impl<T: Clone> Cached<T> {
    fn fresh(slot: &Option<Self>, key: &str) -> Option<T> {
        slot.as_ref().filter(|cached| cached.key == key && cached.at.elapsed() < CACHE_FOR).map(|cached| cached.data.clone())
    }
}

#[derive(Serialize, Deserialize)]
pub struct TournamentEntry {
    acronym: String,
    name: String,
}

#[derive(Deserialize)]
struct TournamentList {
    tournaments: Vec<TournamentEntry>,
}

#[derive(Serialize, Deserialize)]
pub struct TournamentProposal {
    acronym: String,
    name: String,
    link: String,
}

// Finished rooms never change, so their cards survive restarts. Bump the version when card building changes.
const CARDS_FILE: &str = "ranked-cards.json";
const CARDS_VERSION: u32 = 3;
const TOP_OPPONENTS: usize = 8;

#[derive(Serialize, Deserialize)]
struct StoredCards {
    version: u32,
    rules: RankedRules,
    cards: HashMap<u64, Option<RankedCard>>,
}

fn read_cards(data_dir: &std::path::Path, rules: &RankedRules) -> HashMap<u64, Option<RankedCard>> {
    std::fs::read(data_dir.join(CARDS_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<StoredCards>(&bytes).ok())
        .filter(|stored| stored.version == CARDS_VERSION && stored.rules == *rules)
        .map(|stored| stored.cards)
        .unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opponent {
    id: u64,
    username: String,
    matches: u32,
    wins: u32,
    losses: u32,
}

pub struct Dashboard {
    osu: OsuClient,
    http: Client,
    site: String,
    data_dir: PathBuf,
    cache: Mutex<Option<Cached<DashboardData>>>,
    first_page: Mutex<Option<Cached<FeedPage>>>,
    rooms: Mutex<Option<Cached<Vec<RoomSummary>>>>,
    finished_rooms: Mutex<HashMap<u64, Option<RankedCard>>>,
}

fn date_key(date: &str) -> &str {
    date.get(..DATE_PRECISION).unwrap_or(date)
}

// How many entries of each source make up the next page, newest first. Saved matches come
// from a page of at most PAGE_SIZE, so this can never run past what was actually fetched.
fn plan_page(saved: &[Value], rooms: &[RoomSummary]) -> (usize, usize) {
    let (mut from_saved, mut from_rooms) = (0, 0);
    while from_saved + from_rooms < PAGE_SIZE && (from_saved < saved.len() || from_rooms < rooms.len()) {
        let saved_date = saved.get(from_saved).map(|row| date_key(row["startTime"].as_str().unwrap_or_default()));
        let room_date = rooms.get(from_rooms).map(|room| date_key(room.ends_at.as_deref().unwrap_or_default()));
        match (saved_date, room_date) {
            (Some(saved), Some(room)) if saved >= room => from_saved += 1,
            (Some(_), None) => from_saved += 1,
            _ => from_rooms += 1,
        }
    }
    (from_saved, from_rooms)
}

fn score_of(item: &RoomItem, player: u64) -> i64 {
    item.scores.iter().find(|score| score.user_id == player).map_or(0, |score| score.total_score)
}

fn ranked_card(rules: &RankedRules, me: u64, room: u64, events: &RoomEvents, stats: &HashMap<u64, BeatmapStats>) -> Option<RankedCard> {
    if !is_finished(events) {
        return None;
    }

    let mut users: Vec<_> = events.users.iter().collect();
    users.sort_by_key(|user| (user.id != me, user.id));
    let [first, second, ..] = users.as_slice() else {
        return None;
    };
    if first.id != me {
        return None;
    }
    let ids = [first.id, second.id];

    let items = completed_rounds(events);
    if items.is_empty() {
        return None;
    }
    let scores: Vec<Vec<(u64, i64)>> = items.iter().map(|item| item.scores.iter().map(|score| (score.user_id, score.total_score)).collect()).collect();
    let legacy = ranked::legacy_rules(&events.room.starts_at);
    let ruleset = items[0].ruleset_id;
    let played = match &legacy {
        Some(old) => ranked::play_legacy(old, ruleset, ids, &scores),
        None => ranked::play(rules, ids, &scores),
    };
    let side_of = |player: u64| usize::from(player != ids[0]);

    let rounds = items
        .iter()
        .zip(&played.rounds)
        .enumerate()
        .map(|(index, (item, result))| {
            let beatmap = events.beatmaps.iter().find(|beatmap| beatmap.id == item.beatmap_id);
            let set = beatmap.and_then(|beatmap| events.beatmapsets.iter().find(|set| set.id == beatmap.beatmapset_id));
            let values = stats.get(&item.beatmap_id);
            RankedRound {
                round: index + 1,
                title: set.map_or_else(String::new, |set| set.title.clone()),
                version: beatmap.map_or_else(String::new, |beatmap| beatmap.version.clone()),
                stars: beatmap.map_or(0.0, |beatmap| beatmap.difficulty_rating),
                cover: set.and_then(|set| safe_cover(&set.covers.cover)),
                scores: ids.map(|player| score_of(item, player)),
                winner: result.winner.map(side_of),
                damage: result.damage,
                multiplier: result.multiplier,
                life: result.lives,
                skipped: item.played_at.is_none(),
                ar: values.map(|values| values.ar),
                cs: values.map(|values| values.cs),
                od: values.map(|values| values.accuracy),
                hp: values.map(|values| values.drain),
                bpm: values.and_then(|values| values.bpm),
            }
        })
        .collect();

    let mut alive = ids.iter().filter(|player| played.lives[player] > 0);
    let winner = match (alive.next(), alive.next()) {
        (Some(player), None) => Some(side_of(*player)),
        _ => None,
    };

    Some(RankedCard {
        room_id: room,
        legacy_rules: legacy.is_some(),
        date: events.room.ends_at.clone().unwrap_or_else(|| events.room.starts_at.clone()),
        winner,
        max_life: if legacy.is_some() { ranked::LEGACY_MAX_LIFE } else { rules.max_life },
        players: [first, second].map(|user| RankedPlayer { id: user.id, username: user.username.clone(), rounds_won: played.rounds_won[&user.id] }),
        rounds,
    })
}

impl Dashboard {
    pub fn new(osu_api: &str, site: &str, data_dir: PathBuf) -> reqwest::Result<Self> {
        let http = Client::builder()
            .timeout(HTTP_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("oTMD/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Self {
            osu: OsuClient::new(osu_api)?,
            http,
            site: site.into(),
            data_dir,
            cache: Mutex::new(None),
            first_page: Mutex::new(None),
            rooms: Mutex::new(None),
            finished_rooms: Mutex::new(HashMap::new()),
        })
    }

    async fn site_stats(&self, key: &str) -> (SiteStatus, Option<Value>) {
        if key.is_empty() {
            return (SiteStatus::NoKey, None);
        }

        let response = self.http.get(format!("{}/api/match/stats", self.site)).bearer_auth(key).send().await;
        match response {
            Ok(response) if response.status() == StatusCode::UNAUTHORIZED => (SiteStatus::InvalidKey, None),
            Ok(response) if response.status().is_success() => match response.json().await {
                Ok(stats) => (SiteStatus::Ok, Some(stats)),
                Err(_) => (SiteStatus::Unavailable, None),
            },
            _ => (SiteStatus::Unavailable, None),
        }
    }

    async fn supporter(&self, auth: &AuthManager) -> Option<Supporter> {
        let token = auth.access_token()?;
        let response = self.http.get(format!("{}/api/app/supporter", self.site)).bearer_auth(token).send().await.ok()?;
        if !response.status().is_success() {
            return None;
        }
        response.json::<SupporterReply>().await.ok()?.supporter
    }

    // Err when osu! did not answer, so the caller knows not to cache the empty result.
    async fn ranked(&self, auth: &AuthManager) -> Result<Option<RankedSummary>, OsuError> {
        let (Some(token), Some(user)) = (auth.access_token(), auth.user()) else {
            return Ok(None);
        };
        let profile = self.osu.ranked_profile(&token, user.id).await?;
        let ids: Vec<u64> = profile.history.iter().filter_map(|entry| u64::try_from(entry.room_id).ok()).collect();
        let rooms = self.ranked_cards(auth, &ids).await;
        let history = profile.history;
        Ok(profile.stats.map(|stats| RankedSummary {
            history,
            rooms,
            rank: stats.rank,
            rating: stats.rating,
            plays: stats.plays,
            first_placements: stats.first_placements,
            provisional: stats.provisional,
        }))
    }

    async fn saved_matches(&self, key: &str, offset: usize) -> Option<(Vec<Value>, bool)> {
        if key.is_empty() {
            return None;
        }
        let url = format!("{}/api/match/recent", self.site);
        let response = self.http.get(url).bearer_auth(key).query(&[("offset", offset)]).send().await.ok()?;
        let body: Value = response.error_for_status().ok()?.json().await.ok()?;
        let mut matches = body["matches"].as_array()?.clone();
        matches.truncate(PAGE_SIZE);
        Some((matches, body["hasMore"].as_bool().unwrap_or(false)))
    }

    // None when osu! did not answer. Cached so every page pages through the same list.
    async fn played_rooms(&self, auth: &AuthManager) -> Option<Vec<RoomSummary>> {
        let (Some(token), Some(user)) = (auth.access_token(), auth.user()) else {
            return Some(Vec::new());
        };
        let key = user.id.to_string();
        let mut cache = self.rooms.lock().await;
        if let Some(rooms) = Cached::fresh(&cache, &key) {
            return Some(rooms);
        }
        let mut rooms = self.osu.recent_ranked_rooms(&token, MAX_ROOMS).await.ok()?;
        rooms.retain(|room| room.ends_at.is_some());
        rooms.sort_unstable_by_key(|room| Reverse(room.id));
        *cache = Some(Cached { key, at: Instant::now(), data: rooms.clone() });
        Some(rooms)
    }

    // A finished room never changes, so each one costs a single request for the whole session.
    async fn ranked_cards(&self, auth: &AuthManager, rooms: &[u64]) -> Vec<RankedCard> {
        let (Some(token), Some(user)) = (auth.access_token(), auth.user()) else {
            return Vec::new();
        };
        let mut finished = self.finished_rooms.lock().await;
        let rules = saved_rules(&self.data_dir);
        if finished.is_empty() {
            *finished = read_cards(&self.data_dir, &rules);
        }

        // A few at a time: a fresh page of 20 rooms must not hit osu! as one burst.
        let missing: Vec<u64> = rooms.iter().copied().filter(|id| !finished.contains_key(id)).collect();
        let mut pending = missing.into_iter();
        let mut requests = JoinSet::new();
        let spawn = |requests: &mut JoinSet<_>, id: u64| {
            let (osu, token) = (self.osu.clone(), token.clone());
            requests.spawn(async move { (id, osu.room_events(&token, id).await) });
        };
        for id in pending.by_ref().take(MAX_PARALLEL_ROOMS) {
            spawn(&mut requests, id);
        }

        let mut stop = false;
        let mut done_rooms: Vec<(u64, RoomEvents)> = Vec::new();
        while let Some(done) = requests.join_next().await {
            match done {
                Ok((id, Ok(events))) if is_finished(&events) => done_rooms.push((id, events)),
                Ok((_, Err(OsuError::RateLimited(_) | OsuError::Unauthorized))) => stop = true,
                _ => {}
            }
            if !stop && let Some(id) = pending.next() {
                spawn(&mut requests, id);
            }
        }

        // One lookup per 50 maps for AR, CS, OD and HP, shared by every room read above.
        let mut beatmap_ids: Vec<u64> = done_rooms.iter().flat_map(|(_, events)| events.playlist_items.iter().map(|item| item.beatmap_id)).filter(|id| *id != 0).collect();
        beatmap_ids.sort_unstable();
        beatmap_ids.dedup();
        let mut stats: HashMap<u64, BeatmapStats> = HashMap::new();
        let mut stats_complete = true;
        for chunk in beatmap_ids.chunks(BEATMAPS_PER_LOOKUP) {
            if stop {
                stats_complete = false;
                break;
            }
            match self.osu.beatmap_stats(&token, chunk).await {
                Ok(list) => stats.extend(list.into_iter().map(|values| (values.id, values))),
                Err(OsuError::RateLimited(_) | OsuError::Unauthorized) => {
                    stop = true;
                    stats_complete = false;
                }
                Err(_) => stats_complete = false,
            }
        }

        let added = !done_rooms.is_empty();
        for (id, events) in &done_rooms {
            finished.insert(*id, ranked_card(&rules, user.id, *id, events, &stats));
        }

        // Cards missing map values stay in memory only, so the next session can fill them in.
        if added && stats_complete {
            let stored = StoredCards { version: CARDS_VERSION, rules, cards: finished.clone() };
            if let Ok(bytes) = serde_json::to_vec(&stored) {
                let _ = std::fs::write(self.data_dir.join(CARDS_FILE), bytes);
            }
        }

        rooms.iter().filter_map(|id| finished.get(id).cloned().flatten()).collect()
    }

    // The flag is false when a source failed, so the page must not be cached.
    async fn build_page(&self, auth: &AuthManager, key: &str, cursor: FeedCursor) -> (FeedPage, bool) {
        let saved_request = async {
            match cursor.saved {
                Some(offset) => self.saved_matches(key, offset).await,
                None => None,
            }
        };
        let rooms_request = async {
            match cursor.ranked {
                Some(_) => self.played_rooms(auth).await,
                None => Some(Vec::new()),
            }
        };
        let (saved_page, rooms) = tokio::join!(saved_request, rooms_request);
        let site_answered = saved_page.is_some();
        let osu_answered = rooms.is_some();
        let rooms = rooms.unwrap_or_default();
        let (mut saved, saved_has_more) = saved_page.unwrap_or_default();
        let remaining = rooms.get(cursor.ranked.unwrap_or(0)..).unwrap_or_default();

        let (from_saved, from_rooms) = plan_page(&saved, remaining);
        let saved_left = saved.len() > from_saved || saved_has_more;
        saved.truncate(from_saved);
        let ids: Vec<u64> = remaining[..from_rooms].iter().map(|room| room.id).collect();
        let ranked_matches = self.ranked_cards(auth, &ids).await;

        let next_saved = cursor.saved.filter(|_| site_answered && saved_left).map(|offset| offset + from_saved);
        let next_ranked = cursor.ranked.filter(|_| osu_answered).map(|offset| offset + from_rooms).filter(|&offset| offset < rooms.len());
        let page = FeedPage {
            matches: saved,
            ranked_matches,
            next: (next_saved.is_some() || next_ranked.is_some()).then_some(FeedCursor { saved: next_saved, ranked: next_ranked }),
        };
        (page, osu_answered && (site_answered || key.is_empty()))
    }

    // Only the first page is cached: it is the one every visit to the Dashboard asks for.
    pub async fn feed(&self, auth: &AuthManager, settings: &SettingsStore, cursor: FeedCursor) -> FeedPage {
        let key = settings.read(|settings| settings.appSettings.ExportMatches.apikey.clone());
        if cursor != FIRST_PAGE {
            return self.build_page(auth, &key, cursor).await.0;
        }

        let mut first_page = self.first_page.lock().await;
        if let Some(page) = Cached::fresh(&first_page, &key) {
            return page;
        }
        let (data, complete) = self.build_page(auth, &key, cursor).await;
        if complete {
            *first_page = Some(Cached { key, at: Instant::now(), data: data.clone() });
        }
        data
    }

    pub async fn popular_fonts(&self) -> Vec<String> {
        let url = format!("{}/api/fonts/popular", self.site);
        let fetched: reqwest::Result<Value> = async { self.http.get(url).send().await?.error_for_status()?.json().await }.await;
        let Ok(body) = fetched else {
            return Vec::new();
        };

        body["fonts"].as_array().map_or_else(Vec::new, |fonts| fonts.iter().filter_map(Value::as_str).map(String::from).collect())
    }

    pub async fn tournaments(&self) -> Result<Vec<TournamentEntry>, String> {
        let url = format!("{}/api/tournaments/list", self.site);
        let fetched: reqwest::Result<TournamentList> = async { self.http.get(url).send().await?.error_for_status()?.json().await }.await;
        fetched.map(|list| list.tournaments).map_err(|_| "Could not load the tournaments.".to_string())
    }

    // Err when otmd.app did not answer, so the page can tell an outage from an empty list.
    pub async fn notifications(&self, auth: &AuthManager) -> Result<Vec<AppNotification>, String> {
        let Some(token) = auth.access_token() else {
            return Ok(Vec::new());
        };
        let url = format!("{}/api/app/notifications", self.site);
        let fetched: reqwest::Result<NotificationsReply> = async { self.http.get(url).bearer_auth(token).send().await?.error_for_status()?.json().await }.await;
        fetched.map(|reply| reply.notifications).map_err(|_| "Could not reach otmd.app.".into())
    }

    pub async fn mark_notifications_read(&self, auth: &AuthManager, ids: Vec<u64>) -> Result<(), String> {
        let token = auth.access_token().ok_or("Not logged in.")?;
        self.http
            .patch(format!("{}/api/app/notifications", self.site))
            .bearer_auth(token)
            .json(&serde_json::json!({ "ids": ids }))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map(|_| ())
            .map_err(|_| "Could not reach otmd.app.".into())
    }

    pub async fn propose_tournament(&self, auth: &AuthManager, proposal: TournamentProposal) -> Result<(), String> {
        let token = auth.access_token().ok_or("Log in to propose a tournament.")?;
        let response = self
            .http
            .post(format!("{}/api/tournaments/proposals", self.site))
            .bearer_auth(token)
            .json(&proposal)
            .send()
            .await
            .map_err(|_| "Could not reach otmd.app.")?;
        match response.status() {
            status if status.is_success() => Ok(()),
            StatusCode::CONFLICT => Err("This tournament is already listed.".into()),
            StatusCode::BAD_REQUEST => Err("Check the acronym, name and link.".into()),
            StatusCode::UNAUTHORIZED => Err("Log in again to propose a tournament.".into()),
            StatusCode::TOO_MANY_REQUESTS => Err("Too many requests, try again in a minute.".into()),
            _ => Err("Could not send the proposal.".into()),
        }
    }

    // Runs only while the page is open, and the cache keeps page changes from refetching.
    // Everyone met in Ranked Play, most matches first. The first call reads every room once; later ones come from disk.
    pub async fn opponents(&self, auth: &AuthManager) -> Result<Vec<Opponent>, String> {
        let rooms = self.played_rooms(auth).await.ok_or("osu! did not answer. Try again in a moment.")?;
        let ids: Vec<u64> = rooms.iter().map(|room| room.id).collect();
        let mut by_id: HashMap<u64, Opponent> = HashMap::new();
        for card in self.ranked_cards(auth, &ids).await {
            let player = &card.players[1];
            let entry = by_id.entry(player.id).or_insert_with(|| Opponent { id: player.id, username: player.username.clone(), matches: 0, wins: 0, losses: 0 });
            entry.matches += 1;
            match card.winner {
                Some(0) => entry.wins += 1,
                Some(_) => entry.losses += 1,
                None => {}
            }
        }
        let mut opponents: Vec<Opponent> = by_id.into_values().collect();
        opponents.sort_by(|first, second| second.matches.cmp(&first.matches).then(second.wins.cmp(&first.wins)).then(first.username.cmp(&second.username)));
        opponents.truncate(TOP_OPPONENTS);
        Ok(opponents)
    }

    pub async fn get(&self, auth: &AuthManager, settings: &SettingsStore) -> DashboardData {
        let key = settings.read(|settings| settings.appSettings.ExportMatches.apikey.clone());
        let mut cache = self.cache.lock().await;
        if let Some(data) = Cached::fresh(&cache, &key) {
            return data;
        }

        let ((site_status, stats), ranked, supporter) = tokio::join!(self.site_stats(&key), self.ranked(auth), self.supporter(auth));
        let complete = ranked.is_ok() && site_status != SiteStatus::Unavailable;
        let data = DashboardData { site_status, stats, ranked: ranked.ok().flatten(), supporter };
        if complete {
            *cache = Some(Cached { key, at: Instant::now(), data: data.clone() });
        }
        data
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../tests/fixtures/ranked-room.json");
    const ME: u64 = 4001304;

    fn events() -> RoomEvents {
        serde_json::from_str(FIXTURE).unwrap()
    }

    fn card(events: &RoomEvents, me: u64) -> Option<RankedCard> {
        ranked_card(&RankedRules::default(), me, 1, events, &HashMap::new())
    }

    fn saved(dates: &[&str]) -> Vec<Value> {
        dates.iter().map(|date| serde_json::json!({ "startTime": date })).collect()
    }

    fn rooms(dates: &[&str]) -> Vec<RoomSummary> {
        dates.iter().enumerate().map(|(index, date)| RoomSummary { id: index as u64, ends_at: Some((*date).into()) }).collect()
    }

    #[test]
    fn a_page_takes_the_newest_entries_of_both_sources() {
        let saved = saved(&["2026-11-08T10:00:00+00:00", "2026-11-01T10:00:00+00:00"]);
        let rooms = rooms(&["2026-11-09T10:00:00Z", "2026-11-05T10:00:00Z", "2026-10-01T10:00:00Z"]);
        assert_eq!(plan_page(&saved, &rooms), (2, 3));
        assert_eq!(plan_page(&saved, &rooms[..0]), (2, 0));
        assert_eq!(plan_page(&saved[..0], &rooms), (0, 3));
    }

    #[test]
    fn a_page_never_holds_more_than_its_size_and_leaves_older_rooms_for_later() {
        let saved_dates = vec!["2026-11-08T10:00:00Z"; PAGE_SIZE];
        let room_dates = ["2026-11-09T10:00:00Z", "2026-11-01T10:00:00Z"];
        assert_eq!(plan_page(&saved(&saved_dates), &rooms(&room_dates)), (PAGE_SIZE - 1, 1));
    }

    #[test]
    fn a_saved_match_without_a_date_counts_as_the_oldest() {
        let rows = vec![serde_json::json!({ "startTime": null })];
        assert_eq!(plan_page(&rows, &rooms(&["2026-11-09T10:00:00Z"])), (1, 1));
        let mut newest_first = rows.clone();
        newest_first.insert(0, serde_json::json!({ "startTime": "2026-12-01T00:00:00Z" }));
        assert_eq!(plan_page(&newest_first[..1], &rooms(&["2026-11-09T10:00:00Z"])), (1, 1));
    }

    #[test]
    fn a_finished_room_becomes_a_card_with_the_full_health_history() {
        let result = card(&events(), ME).unwrap();
        assert_eq!(result.players[0].id, ME);
        assert_eq!(result.rounds.len(), 5);
        assert!(result.winner.is_some());

        let mut life = [result.max_life, result.max_life];
        for round in &result.rounds {
            let loser = 1 - round.winner.unwrap();
            assert!(round.life[loser] < life[loser], "the loser of round {} lost health", round.round);
            assert_eq!(round.life[1 - loser], life[1 - loser], "the winner kept their health");
            life = round.life;
        }
        assert_eq!(life.iter().filter(|health| **health == 0).count(), 1);
    }

    #[test]
    fn rounds_carry_map_details_and_only_official_covers() {
        let mut room = events();
        let result = card(&room, ME).unwrap();
        assert!(result.rounds.iter().all(|round| !round.title.is_empty() && !round.version.is_empty() && round.stars > 0.0));
        assert!(result.rounds.iter().all(|round| round.cover.as_deref().is_some_and(|cover| cover.starts_with("https://assets.ppy.sh/"))));

        for set in &mut room.beatmapsets {
            set.covers.cover = "https://evil.test/cover.jpg".into();
        }
        assert!(card(&room, ME).unwrap().rounds.iter().all(|round| round.cover.is_none()));
    }

    #[test]
    fn rooms_that_cannot_be_shown_are_left_out() {
        assert!(card(&events(), ME + 1).is_none(), "someone else's room");

        let mut older = events();
        older.room.starts_at = "2026-05-17T23:59:59Z".into();
        assert!(card(&older, ME).unwrap().legacy_rules, "older than the current damage rules: replayed with the old ones");

        let mut live = events();
        live.room.active = true;
        live.room.ends_at = None;
        assert!(card(&live, ME).is_none(), "still being played");
    }
}
