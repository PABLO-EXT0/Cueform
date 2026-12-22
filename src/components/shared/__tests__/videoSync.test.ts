import { describe, expect, it } from 'vitest';
import {
  VIDEO_SEEK_JUMP_MS,
  isPlaybackSeek,
  withMultipartFormat,
  withStartMs,
} from '../videoSync';

describe('isPlaybackSeek', () => {
  it('does not treat a normal playing tick as a seek', () => {
    // 1s tick arriving ~1s later at 1x: expected 11000, actual 11000.
    const prev = { posMs: 10_000, atMs: 1_000, playing: true };
    expect(isPlaybackSeek(prev, 11_000, 2_000, 1)).toBe(false);
  });

  it('accounts for playback speed when extrapolating', () => {
    const prev = { posMs: 10_000, atMs: 1_000, playing: true };
    // 2x: 1s real time = 2s media time, expected 12000.
    expect(isPlaybackSeek(prev, 12_000, 2_000, 2)).toBe(false);
    expect(isPlaybackSeek(prev, 11_000, 2_000, 2)).toBe(false); // within threshold
  });

  it('detects a jump beyond the threshold in either direction', () => {
    const prev = { posMs: 10_000, atMs: 1_000, playing: true };
    expect(isPlaybackSeek(prev, 10_000 + 1_000 + VIDEO_SEEK_JUMP_MS + 1, 2_000, 1)).toBe(true);
    expect(isPlaybackSeek(prev, 2_000, 2_000, 1)).toBe(true);
  });

  it('while paused, expects the position to stay put', () => {
    const paused = { posMs: 50_000, atMs: 1_000, playing: false };
    expect(isPlaybackSeek(paused, 50_000, 9_000, 1)).toBe(false);
    expect(isPlaybackSeek(paused, 80_000, 9_000, 1)).toBe(true);
  });

  it('treats a backwards seek while playing as a seek', () => {
    const prev = { posMs: 60_000, atMs: 1_000, playing: true };
    expect(isPlaybackSeek(prev, 5_000, 1_500, 1)).toBe(true);
  });
});

describe('stream URL helpers', () => {
  it('sets start_ms to the rounded, clamped position', () => {
    const url = 'http://127.0.0.1:5000/mjpeg/abc?start_ms=0';
    expect(withStartMs(url, 27_000.4)).toBe('http://127.0.0.1:5000/mjpeg/abc?start_ms=27000');
    expect(withStartMs(url, -5)).toBe('http://127.0.0.1:5000/mjpeg/abc?start_ms=0');
  });

  it('returns malformed URLs unchanged', () => {
    expect(withStartMs('/relative/mjpeg/abc', 100)).toBe('/relative/mjpeg/abc');
    expect(withMultipartFormat('/relative/mjpeg/abc')).toBe('/relative/mjpeg/abc');
  });

  it('adds format=multipart for the img fallback', () => {
    const url = 'http://127.0.0.1:5000/mjpeg/abc?start_ms=27000';
    expect(withMultipartFormat(url)).toBe(
      'http://127.0.0.1:5000/mjpeg/abc?start_ms=27000&format=multipart',
    );
  });
});
