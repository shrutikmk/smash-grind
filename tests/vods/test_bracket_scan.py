"""Frame index mapping and the YouTube cookie retry for bracket lookups."""

import subprocess

import pytest

from server.vods.bracket_scan import (
    COOKIES_REJECTED,
    COOKIES_UNAVAILABLE,
    frames_from_ocr,
    public_lookup_error,
    run_with_cookie_retry,
)


def test_frames_from_ocr_uses_the_file_index():
    text = "f00001.jpg\tnazura\nf00003.jpg\tsparg0\nnoise\n"
    assert frames_from_ocr(text, 20) == [
        {"t": 0, "text": "nazura"},
        {"t": 40, "text": "sparg0"},
    ]


STREAMS = ["--flat-playlist", "https://www.youtube.com/@SirWester/streams"]


def _result(code: int, stderr: str = "", stdout: str = "{}") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(STREAMS, code, stdout=stdout, stderr=stderr)


def test_public_lookup_error_hides_the_extractor_line():
    raw = (
        "[youtube:tab] @Sir Wester/streams: Unable to download API page: "
        "HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)"
    )
    assert public_lookup_error(raw) == "YouTube has no page at that address."
    assert public_lookup_error("[youtube:tab] @SirWester: This channel does not have a streams tab") == (
        "That channel has no public recordings."
    )


def test_anonymous_listing_does_not_read_cookies():
    calls = []

    def invoke(args, *, cookies, extra, timeout):
        calls.append((cookies, extra))
        return _result(0)

    run_with_cookie_retry(STREAMS, 10, invoke=invoke, acquire=lambda: "c.txt", status_fn=lambda _m: None)
    assert calls == [(None, [])]


def test_cookie_block_refreshes_and_retries_once():
    calls = []

    def invoke(args, *, cookies, extra, timeout):
        calls.append((cookies, extra))
        if not cookies:
            return _result(1, "ERROR: Sign in to confirm you're not a bot")
        return _result(0, stdout='{"id":"x"}')

    run_with_cookie_retry(STREAMS, 10, invoke=invoke, acquire=lambda: "c.txt", status_fn=lambda _m: None)
    assert calls == [(None, []), ("c.txt", [])]


def test_unrelated_failure_does_not_refresh_cookies():
    def invoke(args, *, cookies, extra, timeout):
        return _result(1, "ERROR: Unable to download video data")

    def acquire():
        raise AssertionError("cookies should stay untouched")

    with pytest.raises(SystemExit) as err:
        run_with_cookie_retry(STREAMS, 10, invoke=invoke, acquire=acquire, status_fn=lambda _m: None)
    assert err.value.code == "Unable to download video data"


def test_rejected_cookies_do_not_dump_the_ytdlp_log():
    warning = (
        '[vods.youtube] WARNING yt-dlp: Skipping client "android_vr" since it does not support cookies\n'
        "ERROR: Sign in to confirm you're not a bot"
    )

    def invoke(args, *, cookies, extra, timeout):
        return _result(1, warning)

    with pytest.raises(SystemExit) as err:
        run_with_cookie_retry(STREAMS, 10, invoke=invoke, acquire=lambda: "c.txt", status_fn=lambda _m: None)
    assert err.value.code == COOKIES_REJECTED
    assert "android_vr" not in err.value.code
    assert "Export cookies" not in err.value.code


def test_missing_browser_session_is_its_own_error():
    def invoke(args, *, cookies, extra, timeout):
        return _result(1, "ERROR: HTTP Error 403: Forbidden")

    with pytest.raises(SystemExit) as err:
        run_with_cookie_retry(STREAMS, 10, invoke=invoke, acquire=lambda: None, status_fn=lambda _m: None)
    assert err.value.code == COOKIES_UNAVAILABLE


def test_authcheck_retries_with_the_refreshed_cookies():
    calls = []

    def invoke(args, *, cookies, extra, timeout):
        calls.append(extra)
        if extra:
            return _result(0)
        return _result(
            1,
            'ERROR: [youtube:tab] pass "--extractor-args youtubetab:skip=authcheck" to skip this check',
        )

    run_with_cookie_retry(STREAMS, 10, invoke=invoke, acquire=lambda: "c.txt", status_fn=lambda _m: None)
    assert calls == [[], [], ["--extractor-args", "youtubetab:skip=authcheck"]]


def test_twitch_failure_does_not_refresh_youtube_cookies():
    def invoke(args, *, cookies, extra, timeout):
        return _result(1, "ERROR: HTTP Error 403: Forbidden")

    def acquire():
        raise AssertionError("youtube cookies do not apply to twitch")

    with pytest.raises(SystemExit) as err:
        run_with_cookie_retry(
            ["https://www.twitch.tv/videos/1"],
            10,
            invoke=invoke,
            acquire=acquire,
            status_fn=lambda _m: None,
        )
    assert err.value.code == "The lookup was refused."
