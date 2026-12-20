"""Reading a Spotify page's track list (no network)."""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "pipeline"))
import bdj_spotify  # noqa: E402


def page(entity):
    data = {"props": {"pageProps": {"state": {"data": {"entity": entity}}}}}
    return '<html><script id="__NEXT_DATA__" type="application/json">%s</script></html>' % json.dumps(data)


class SpotifyTest(unittest.TestCase):
    def test_links(self):
        self.assertTrue(bdj_spotify.is_link("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc"))
        self.assertTrue(bdj_spotify.is_link("https://open.spotify.com/intl-de/album/4aawyAB9vmqN3uQ7FjRGTy"))
        self.assertFalse(bdj_spotify.is_link("https://www.youtube.com/playlist?list=PL123"))
        self.assertFalse(bdj_spotify.is_link("https://open.spotify.com/artist/123"))

    def test_playlist_tracks(self):
        html = page({"type": "playlist", "trackList": [
            {"title": "Show Me Love", "subtitle": "Robin S,\u00a0Someone", "duration": 269000, "entityType": "track"},
            {"title": "An Episode", "subtitle": "A Show", "duration": 1000, "entityType": "episode"},
            {"title": "", "subtitle": "Nobody", "duration": 1000, "entityType": "track"}]})
        self.assertEqual(bdj_spotify.parse(html), [{"artist": "Robin S, Someone", "title": "Show Me Love", "seconds": 269}])

    def test_single_track(self):
        html = page({"type": "track", "name": "One", "artists": [{"name": "A"}, {"name": "B"}], "duration": 61500})
        self.assertEqual(bdj_spotify.parse(html), [{"artist": "A, B", "title": "One", "seconds": 61}])

    def test_page_without_list(self):
        with self.assertRaises(ValueError):
            bdj_spotify.parse("<html>please log in</html>")

    def test_search_address(self):
        url = bdj_spotify.search_url({"artist": "A & B", "title": "C #1", "seconds": 1})
        self.assertEqual(url, "https://music.youtube.com/search?q=A%20%26%20B%20C%20%231#songs")


if __name__ == "__main__":
    unittest.main()
