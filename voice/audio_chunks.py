"""Bound conversion memory and crossfade overlapping chunks without losing duration."""
import numpy as np


def chunk_ranges(length, sample_rate, seconds=4, overlap_seconds=.12):
    size = max(1, round(seconds * sample_rate))
    overlap = round(overlap_seconds * sample_rate)
    if overlap < 0 or overlap >= size:
        raise ValueError('Overlap must be shorter than the chunk')
    start = 0
    while start < length:
        end = min(length, start + size)
        yield start, end
        if end == length:
            break
        start = end - overlap


def join_chunks(chunks, source_length, source_rate, output_rate):
    size = round(source_length * output_rate / source_rate)
    result = np.zeros(size, dtype=np.float32)
    weights = np.zeros(size, dtype=np.float32)
    previous_end = 0
    for start, end, audio in chunks:
        first = round(start * output_rate / source_rate)
        last = round(end * output_rate / source_rate)
        count = last - first
        audio = np.asarray(audio, dtype=np.float32)
        if not np.isfinite(audio).all() or abs(len(audio) - count) > output_rate * .1:
            raise ValueError('Invalid converted chunk length or samples')
        audio = np.pad(audio[:count], (0, max(0, count - len(audio))))
        ramp = np.ones(count, dtype=np.float32)
        overlap = max(0, min(previous_end - first, count))
        if overlap:
            fade = np.linspace(0, 1, overlap, dtype=np.float32)
            result[first:first + overlap] *= 1 - fade
            weights[first:first + overlap] *= 1 - fade
            ramp[:overlap] = fade
        result[first:last] += audio * ramp
        weights[first:last] += ramp
        previous_end = last
    if np.any(weights == 0):
        raise ValueError('Missing converted audio chunk')
    return result / weights
