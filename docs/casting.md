# Playing on a TV

How to send a movie or episode from Finderella to a TV, what it needs, and what to check
when it doesn't work.

|                 | Where                                                                       | How                              |
| --------------- | --------------------------------------------------------------------------- | -------------------------------- |
| **Google Cast** | Chrome, Edge and other Chromium browsers, on a computer or an Android phone | The Cast button in the player    |
| **AirPlay**     | Safari on iPhone, iPad and Mac                                              | The AirPlay button in the player |
| **Miracast**    | Windows and Android, outside the browser                                    | Mirror the whole screen (below)  |

> Casting and AirPlay were built and tested against simulated TVs. They have not yet been
> tried on real Chromecast or AirPlay hardware. If something behaves differently on yours,
> please report it.

## Google Cast

Press the Cast button in the player and pick a TV. Playback moves there at the same
position, and the browser becomes the remote: seek, volume, quality, audio, subtitles,
skip intro, next episode.

- You can leave the player. The TV keeps playing, and a bar at the bottom of every page
  shows what's on, with pause and stop. Starting another title plays it on the TV too.
- Reloading the page picks the running TV up again.
- **Stop casting** brings the video back to the browser, paused where the TV stopped.
- Nothing is loaded from Google until someone presses Cast. After that, the browser loads
  Google's Cast script from `gstatic.com`.

### What it needs

The TV fetches the video from your hub by itself; the browser only tells it the address.
So the hub's address has to work **for the TV**:

- **HTTPS with a certificate from a public authority** (Let's Encrypt is fine). On plain
  `http://` browsers don't offer casting, so there is no Cast button. Self-signed
  certificates are refused by the TV.
- **A public name or an address on the TV's network.** Many Cast devices ask Google's DNS
  servers, so names that only your router knows don't resolve. `localhost` never works.

### What the TV gets

- An H.264 MP4 of up to 1080p with AAC or MP3 audio is sent as it is.
- Everything else (MKV, HEVC, 4K, HDR, Dolby audio) is converted to 1080p H.264 with
  stereo sound, live, by the device that stores the file.

That conversion is the part a small device can struggle with. The browser often avoids it
by repackaging an MKV itself, which it can't do for a TV. To see whether a device keeps up
without a TV at hand, play one of its MKV files in the browser and choose **1080p** instead
of **Original** in the quality menu: that asks for the same kind of conversion. If it plays
smoothly there, it will on the TV. If it keeps stopping to load, pick 720p when casting.

### When the tab is closed

The TV plays to the end of the title. Without the page, Finderella doesn't learn how far it
got, and the next episode doesn't start. A locked phone usually catches up when you unlock
it.

## AirPlay

In Safari, press the AirPlay button. MP4 files go straight to the TV. For other files the
player first prepares a version AirPlay can use and then shows **Choose a TV**, so it takes
a second press. Subtitles may not show on the TV.

Keep the page open: closing it ends playback.

## Miracast

Browsers can't start Miracast, so Finderella has no button for it. Mirror the screen from
the system instead, then play in the browser in fullscreen:

- **Windows:** press `Win` + `K` and pick the TV.
- **Android:** the quick setting called _Smart View_, _Cast_ or _Screen share_, depending on
  the maker.

## Not possible while casting

- Watch parties: they play in the browser, so there is no Cast or AirPlay button in one.
  Joining a party stops a running cast. If AirPlay is already on when a party starts, it
  stays on until you turn it off with its button. To watch a party on a TV, mirror the
  screen (above).
- Downloading new subtitles from the remote. Download them in the player first.
