//! Shuffle keeps the queue itself in play order. `order[i]` is where queue entry `i` sits in the
//! unshuffled queue, so switching shuffle off can restore it and duplicates stay distinct.
//! `order` is as long as the queue while shuffle is on and empty while it is off.

use agmusic_plugin_api::Track;
use rand::seq::SliceRandom;

/// The order of a queue of `len` songs that has not been shuffled yet.
pub(super) fn identity(len: usize) -> Vec<u32> {
    (0..len as u32).collect()
}

/// Whether `order` can describe a queue of `len` songs (each position exactly once).
pub(super) fn is_valid(order: &[u32], len: usize) -> bool {
    let mut sorted = order.to_vec();
    sorted.sort_unstable();
    sorted == identity(len)
}

/// Records `count` songs inserted at queue index `at`: at the end they are also last in the
/// original order, elsewhere they follow the song they were put after.
pub(super) fn inserted(order: &mut Vec<u32>, at: usize, count: usize) {
    let pos = if at >= order.len() {
        order.len() as u32
    } else if at == 0 {
        0
    } else {
        order[at - 1] + 1
    };
    let count = count as u32;
    for rank in order.iter_mut().filter(|rank| **rank >= pos) {
        *rank += count;
    }
    let at = at.min(order.len());
    order.splice(at..at, pos..pos + count);
}

/// Records the removal of queue index `at`.
pub(super) fn removed(order: &mut Vec<u32>, at: usize) {
    if at >= order.len() {
        return;
    }
    let gone = order.remove(at);
    for rank in order.iter_mut().filter(|rank| **rank > gone) {
        *rank -= 1;
    }
}

/// Gives the song at queue index `at`, so far last in the original order, the place `rank`.
pub(super) fn restore_rank(order: &mut [u32], at: usize, rank: u32) {
    let last = order.len().saturating_sub(1) as u32;
    if order.get(at) != Some(&last) || rank > last {
        return;
    }
    for r in order.iter_mut().filter(|r| **r >= rank) {
        *r += 1;
    }
    order[at] = rank;
}

/// Records a manual move; the song keeps its place in the original order.
pub(super) fn moved(order: &mut Vec<u32>, from: usize, to: usize) {
    if from < order.len() && to < order.len() {
        let rank = order.remove(from);
        order.insert(to, rank);
    }
}

/// Shuffles the songs from queue index `start` on.
pub(super) fn shuffle_from(queue: &mut [Track], order: &mut [u32], start: usize) {
    if order.len() != queue.len() || start >= queue.len() {
        return;
    }
    let mut tail: Vec<(Track, u32)> = queue[start..]
        .iter()
        .cloned()
        .zip(order[start..].iter().copied())
        .collect();
    tail.shuffle(&mut rand::thread_rng());
    for (offset, (track, rank)) in tail.into_iter().enumerate() {
        queue[start + offset] = track;
        order[start + offset] = rank;
    }
}

/// Puts the queue back in its original order and returns where `current` ended up.
pub(super) fn restore(
    queue: &mut Vec<Track>,
    order: &mut Vec<u32>,
    current: Option<usize>,
) -> Option<usize> {
    if order.len() != queue.len() {
        order.clear();
        return current;
    }
    let current_rank = current.and_then(|i| order.get(i).copied());
    let mut entries: Vec<(u32, Track)> = order.drain(..).zip(queue.drain(..)).collect();
    entries.sort_by_key(|(rank, _)| *rank);
    let found = current_rank.and_then(|r| entries.iter().position(|(rank, _)| *rank == r));
    queue.extend(entries.into_iter().map(|(_, track)| track));
    found.or(current)
}

/// Reshuffles the whole queue for another round of repeat-all. A playable song other than the one
/// at `played` goes first when there is one. Returns `(next index, new index of the played song)`.
pub(super) fn reshuffle_round(
    queue: &mut [Track],
    order: &mut [u32],
    played: usize,
    playable: impl Fn(&Track) -> bool,
) -> Option<(usize, usize)> {
    let played_rank = *order.get(played)?;
    let played_track = queue.get(played)?.clone();
    shuffle_from(queue, order, 0);
    let other = queue.iter().position(|t| {
        playable(t) && (t.id != played_track.id || t.plugin_id != played_track.plugin_id)
    });
    let next = match other {
        Some(found) => {
            queue.swap(0, found);
            order.swap(0, found);
            0
        }
        None => queue.iter().position(&playable)?,
    };
    let played_now = order.iter().position(|r| *r == played_rank)?;
    Some((next, played_now))
}
