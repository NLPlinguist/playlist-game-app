/**
 * Extracts an 11-character YouTube video ID from standard YouTube,
 * YouTube Music, youtu.be, or Shorts URLs.
 */
export function cleanYouTubeUrl(url, fallbackVideoId = null) {
  const id = fallbackVideoId || extractYouTubeId(url);
  return id ? `https://www.youtube.com/watch?v=${id}` : (url || '');
}

export function extractYouTubeId(url) {
  if (!url) return null;
  const patterns = [
    /(?:youtube\.com\/watch\?v=|music\.youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/
  ];
  for (const re of patterns) {
    const match = url.trim().match(re);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Creates a PUBLIC YouTube playlist under the authenticated Gamemaster's
 * YouTube account, inserts every song in randomized order, and returns
 * BOTH the YouTube and paired YouTube Music URLs.
 */
export async function createRandomizedYouTubePlaylist({ accessToken, title, description, songs }) {
  if (!accessToken) throw new Error('Missing YouTube OAuth access token. Reconnect as Gamemaster.');

  // 1. Create the public playlist
  const createRes = await fetch('https://www.googleapis.com/youtube/v3/playlists?part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      snippet: { title, description },
      status: { privacyStatus: 'public' }
    })
  });

  if (!createRes.ok) {
    const err = await createRes.json().catch(() => ({}));
    throw new Error(err?.error?.message || `YouTube playlist creation failed (${createRes.status})`);
  }

  const playlist = await createRes.json();
  const playlistId = playlist.id;

  // 2. Fisher-Yates shuffle songs and insert sequentially to preserve random order
  const randomized = shuffleArray(songs);
  const insertedOrder = [];

  for (const song of randomized) {
    const videoId = song.videoId || extractYouTubeId(song.url);
    if (!videoId) continue;

    const itemRes = await fetch('https://www.googleapis.com/youtube/v3/playlistItems?part=snippet', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        snippet: {
          playlistId,
          position: insertedOrder.length,
          resourceId: { kind: 'youtube#video', videoId }
        }
      })
    });

    if (itemRes.ok) {
      insertedOrder.push(song.id);
    }
  }

  return {
    playlistId,
    youtubeUrl: `https://www.youtube.com/playlist?list=${playlistId}`,
    ytMusicUrl: `https://music.youtube.com/playlist?list=${playlistId}`,
    playlistOrder: insertedOrder
  };
}
