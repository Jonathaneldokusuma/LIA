import unittest
import numpy as np
from audio_chunks import chunk_ranges, join_chunks


class ChunkTests(unittest.TestCase):
    def test_duration_and_seams(self):
        for seconds in [.01, 4, 4.01, 8, 25.78275, 90]:
            with self.subTest(seconds=seconds):
                rate = 32000
                original = np.sin(np.arange(round(seconds * rate)) * .04).astype(np.float32)
                ranges = list(chunk_ranges(len(original), rate))
                self.assertTrue(all(end-start <= 4*rate for start, end in ranges))
                joined = join_chunks(((start, end, original[start:end]) for start, end in ranges), len(original), rate, rate)
                self.assertEqual(len(joined), len(original))
                np.testing.assert_allclose(joined, original, atol=1e-6)

    def test_rate_change(self):
        ranges = list(chunk_ranges(22050 * 17, 22050))
        joined = join_chunks(((a, b, np.ones(round(b*32000/22050)-round(a*32000/22050))) for a, b in ranges),22050*17,22050,32000)
        self.assertEqual(len(joined),32000*17)
        np.testing.assert_allclose(joined,1)

    def test_invalid_chunk(self):
        with self.assertRaises(ValueError):
            join_chunks([(0,100,np.full(100,np.nan))],100,100,100)
        with self.assertRaises(ValueError):
            join_chunks([],100,100,100)


if __name__ == '__main__':
    unittest.main()
