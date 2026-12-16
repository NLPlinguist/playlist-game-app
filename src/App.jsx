import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Copy,
  Crown,
  Disc3,
  Edit3,
  Eye,
  Lock,
  LogOut,
  Music,
  Play,
  Plus,
  Share2,
  Sparkles,
  Trash2,
  Trophy,
  Vote,
  Youtube,
  Zap
} from 'lucide-react';
import { auth, db, logout, signInGamemasterWithYouTube, signInPlayer } from './firebase';
import { cleanYouTubeUrl, createRandomizedYouTubePlaylist, extractYouTubeId, shuffleArray } from './youtube';

const DEFAULT_MAGIC_BOY = { enabled: false, bonusFirst: 3, bonusSecond: 2, bonusThird: 1 };
const PALETTE = ['#8b5cf6', '#ec4899', '#3b82f6', '#10b981', '#f59e0b', '#06b6d4', '#f97316', '#6366f1', '#14b8a6', '#ef4444', '#a855f7'];
const EMOJI_CHOICES = ['🎧', '🎸', '🎹', '🎤', '🎷', '💿', '🔥', '⚡', '👑', '💀', '👾', '🦊', '🐸', '🦖', '🐺', '🦉', '🦄', '👻', '🌙', '🍄', '🌵', '🚀', '🎭', '🍕'];

function getMagicBoyBonus(round, voterId, rawScore) {
  const mb = round?.magicBoy;
  if (!mb?.enabled || !voterId || voterId !== round?.promptAuthorId) return 0;
  if (rawScore === 5) return Number(mb.bonusFirst) || 0;
  if (rawScore === 3) return Number(mb.bonusSecond) || 0;
  if (rawScore === 2) return Number(mb.bonusThird) || 0;
  return 0;
}

function getEffectiveScore(round, voterId, rawScore) {
  if (typeof rawScore !== 'number' || Number.isNaN(rawScore)) return rawScore;
  return rawScore + getMagicBoyBonus(round, voterId, rawScore);
}

function getHeatStyle(val, min, max) {
  if (max <= min) return { backgroundColor: 'rgba(16,185,129,0.28)', color: '#d1fae5' };
  const ratio = (val - min) / (max - min);
  if (ratio >= 0.8) return { backgroundColor: '#10b981', color: '#022c22' };
  if (ratio >= 0.6) return { backgroundColor: '#84cc16', color: '#1a2e05' };
  if (ratio >= 0.4) return { backgroundColor: '#eab308', color: '#422006' };
  if (ratio >= 0.2) return { backgroundColor: '#f97316', color: '#431407' };
  return { backgroundColor: '#ef4444', color: '#fff1f2' };
}

function computeRoundStats(round, ballotsByVoter) {
  const songTotals = {};
  (round.songs || []).forEach(s => { songTotals[s.id] = 0; });
  Object.entries(ballotsByVoter || {}).forEach(([voterKey, b]) => {
    const scores = b?.scores || b || {};
    (round.songs || []).forEach(s => {
      const eff = getEffectiveScore(round, voterKey, scores[s.id]);
      if (typeof eff === 'number' && !Number.isNaN(eff)) {
        songTotals[s.id] += eff;
      }
    });
  });
  const vals = Object.values(songTotals);
  const maxPts = vals.length ? Math.max(...vals) : 0;
  const minPts = vals.length ? Math.min(...vals) : 0;
  const winningSongs = (round.songs || []).filter(s => songTotals[s.id] === maxPts && maxPts > 0);
  return { songTotals, maxPts, minPts, winningSongs, isTie: winningSongs.length > 1 };
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [ytToken, setYtToken] = useState(null);

  const [seasons, setSeasons] = useState([]);
  const [selectedSeasonId, setSelectedSeasonId] = useState('');
  const [rounds, setRounds] = useState([]);
  const [activeTab, setActiveTab] = useState('vote');
  const [activeRoundId, setActiveRoundId] = useState('');

  // Ballots state
  const [draftBallot, setDraftBallot] = useState({});
  const [mySubmittedBallot, setMySubmittedBallot] = useState(null);
  const [isEditingBallot, setIsEditingBallot] = useState(false);
  const [voteManner, setVoteManner] = useState('');
  const [otherSeasonSongs, setOtherSeasonSongs] = useState([]);
  const [allRevealedBallots, setAllRevealedBallots] = useState({});
  const [gmLockedBallots, setGmLockedBallots] = useState({});

  // Modals & form state
  const [showNewSeasonModal, setShowNewSeasonModal] = useState(false);
  const [pendingDeleteRound, setPendingDeleteRound] = useState(null);
  const [newSeasonName, setNewSeasonName] = useState('2026 Season 4');
  const [newSeasonRounds, setNewSeasonRounds] = useState(11);

  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileEmoji, setProfileEmoji] = useState('🎧');

  const [subInputs, setSubInputs] = useState({});
  const [sdForm, setSdForm] = useState({ roundId: '', p1: '', p2: '' });
  const [sdSongInput, setSdSongInput] = useState({ title: '', url: '' });

  const [toast, setToast] = useState(null);
  const [errorBanner, setErrorBanner] = useState('');

  function notify(msg, type = 'info') {
    setToast({ msg, type });
    setTimeout(() => setToast(prev => (prev?.msg === msg ? null : prev)), 3500);
  }

  // 1. Auth listener
  useEffect(() => onAuthStateChanged(auth, (u) => {
    setUser(u);
    setAuthReady(true);
  }), []);

  // 2. Dynamic Seasons listener
  useEffect(() => {
    if (!user) return;
    setErrorBanner('');
    return onSnapshot(
      collection(db, 'seasons'),
      (snap) => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setSeasons(list);
        if (list.length > 0 && (!selectedSeasonId || !list.some(s => s.id === selectedSeasonId))) {
          setSelectedSeasonId(list[0].id);
        }
      },
      (err) => setErrorBanner(`Firestore error reading seasons: ${err.message}`)
    );
  }, [user, selectedSeasonId]);

  const season = useMemo(() => seasons.find(s => s.id === selectedSeasonId) || null, [seasons, selectedSeasonId]);

  const myPlayer = useMemo(() => {
    if (!season || !user) return null;
    return (season.players || []).find(p => p.uid === user.uid || p.id === user.uid) || null;
  }, [season, user]);

  // Helper to resolve player display info from either uid or legacy string playerId
  function resolvePlayer(idOrUid) {
    if (!idOrUid) return { id: '', name: 'Unassigned', short: '—', emoji: '🎵', color: '#64748b' };
    const found = (season?.players || []).find(p => p.id === idOrUid || p.uid === idOrUid);
    if (found) return { emoji: '🎧', ...found };
    return { id: idOrUid, name: idOrUid, short: String(idOrUid).slice(0, 8), emoji: '🎧', color: '#64748b' };
  }

  const isGM = Boolean(user && season && (!season.gamemasterUid || season.gamemasterUid === user.uid));

  function isOwnSong(song) {
    if (!song || !user) return false;
    return song.playerUid === user.uid || (myPlayer && song.playerId === myPlayer.id);
  }

  function getOrderedSongs(round) {
    const songs = round?.songs || [];
    const order = round?.playlistOrder || [];
    if (!order.length) return songs;
    const byId = new Map(songs.map(s => [s.id, s]));
    const ordered = order.map(id => byId.get(id)).filter(Boolean);
    const seen = new Set(ordered.map(s => s.id));
    songs.forEach(s => { if (!seen.has(s.id)) ordered.push(s); });
    return ordered;
  }

  // Players who submitted a song in this specific round (fallback to all season players if none)
  function getRoundParticipants(round) {
    const songs = round?.songs || [];
    const seasonPlayers = season?.players || [];
    if (!songs.length) return seasonPlayers;
    const matched = seasonPlayers.filter(p =>
      songs.some(s => (s.playerUid && p.uid && s.playerUid === p.uid) || s.playerId === p.id)
    );
    return matched.length ? matched : seasonPlayers;
  }

  // Prompt first-time player in a season to set their name & emoji
  useEffect(() => {
    if (user && season && !myPlayer) {
      setProfileName((user.displayName || '').split(' ')[0] || '');
      setProfileEmoji(EMOJI_CHOICES[Math.floor(Math.random() * EMOJI_CHOICES.length)]);
      setShowProfileModal(true);
    }
  }, [user?.uid, season?.id, Boolean(myPlayer)]);

  // 3. Dynamic Rounds listener
  useEffect(() => {
    if (!user || !selectedSeasonId) { setRounds([]); return; }
    return onSnapshot(
      collection(db, 'seasons', selectedSeasonId, 'rounds'),
      (snap) => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.number || 0) - (b.number || 0));
        setRounds(list);
        if (list.length > 0 && (!activeRoundId || !list.some(r => r.id === activeRoundId))) {
          const voting = list.find(r => r.status === 'VOTING') || list[0];
          setActiveRoundId(voting.id);
        }
      },
      (err) => setErrorBanner(`Firestore error reading rounds: ${err.message}`)
    );
  }, [user, selectedSeasonId]);

  const activeRound = useMemo(() => rounds.find(r => r.id === activeRoundId) || rounds[0] || null, [rounds, activeRoundId]);

  // Fetch all songs from other seasons for cross-season duplicate verification
  useEffect(() => {
    if (!user || !seasons.length) { setOtherSeasonSongs([]); return; }
    const others = seasons.filter(s => s.id !== selectedSeasonId);
    if (!others.length) { setOtherSeasonSongs([]); return; }
    Promise.all(
      others.map(async (s) => {
        try {
          const snap = await getDocs(collection(db, 'seasons', s.id, 'rounds'));
          const items = [];
          snap.docs.forEach(d => {
            const rd = d.data();
            (rd.songs || []).forEach(song => {
              items.push({
                seasonId: s.id,
                seasonName: s.name,
                roundId: d.id,
                roundNumber: rd.number,
                songId: song.id,
                playerUid: song.playerUid,
                playerId: song.playerId,
                videoId: song.videoId || extractYouTubeId(song.url),
                title: song.title || ''
              });
            });
          });
          return items;
        } catch {
          return [];
        }
      })
    ).then(arrays => setOtherSeasonSongs(arrays.flat()));
  }, [user, seasons, selectedSeasonId]);

  // Combined index of all songs across every round of every season (live for current season + fetched for other seasons)
  const allSongsIndex = useMemo(() => {
    const current = [];
    rounds.forEach(rd => {
      (rd.songs || []).forEach(song => {
        current.push({
          seasonId: selectedSeasonId,
          seasonName: season?.name || 'Current Season',
          roundId: rd.id,
          roundNumber: rd.number,
          songId: song.id,
          playerUid: song.playerUid,
          playerId: song.playerId,
          videoId: song.videoId || extractYouTubeId(song.url),
          title: song.title || ''
        });
      });
    });
    return [...current, ...otherSeasonSongs];
  }, [rounds, selectedSeasonId, season?.name, otherSeasonSongs]);

  function checkSubmissionDuplicate(roundId, title, url) {
    const vid = extractYouTubeId(url);
    const normTitle = (title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const others = allSongsIndex.filter(item => {
      const isMyOwnInThisRound =
        item.seasonId === selectedSeasonId &&
        item.roundId === roundId &&
        (item.playerUid === user?.uid || (myPlayer && item.playerId === myPlayer.id));
      return !isMyOwnInThisRound;
    });
    const exactMatch = vid ? others.find(item => item.videoId && item.videoId === vid) : null;
    const titleMatch = (!exactMatch && normTitle)
      ? others.find(item => item.title.trim().toLowerCase().replace(/\s+/g, ' ') === normTitle)
      : null;
    return { exactMatch, titleMatch };
  }

  // 4. Load my ballot + revealed ballots
  useEffect(() => {
    setIsEditingBallot(false);
    if (!user || !selectedSeasonId || !activeRound) return;
    getDoc(doc(db, 'seasons', selectedSeasonId, 'rounds', activeRound.id, 'ballots', user.uid))
      .then((snap) => {
        if (snap.exists()) {
          setMySubmittedBallot(snap.data().scores || {});
          setVoteManner(snap.data().manner || '');
        } else {
          setMySubmittedBallot(null);
          setVoteManner('');
          const init = {};
          (activeRound.songs || []).forEach(s => {
            if (s.playerUid === user.uid || (myPlayer && s.playerId === myPlayer.id)) init[s.id] = 'X';
          });
          setDraftBallot(init);
        }
      })
      .catch(() => {});
  }, [user, selectedSeasonId, activeRound?.id, activeRound?.status, myPlayer?.id]);

  useEffect(() => {
    if (!user || !selectedSeasonId || !rounds.length) return;
    const revealed = rounds.filter(r => r.status === 'REVEALED');
    Promise.all(
      revealed.map(async (r) => {
        try {
          const snap = await getDocs(collection(db, 'seasons', selectedSeasonId, 'rounds', r.id, 'ballots'));
          const map = {};
          snap.docs.forEach(d => {
            const data = d.data();
            map[data.voterPlayerId || d.id] = data;
          });
          return [r.id, map];
        } catch {
          return [r.id, {}];
        }
      })
    ).then((entries) => {
      const next = {};
      entries.forEach(([id, map]) => { next[id] = map; });
      setAllRevealedBallots(next);
    });

    if (isGM) {
      const locked = rounds.filter(r => r.status === 'LOCKED');
      Promise.all(
        locked.map(async (r) => {
          try {
            const snap = await getDocs(collection(db, 'seasons', selectedSeasonId, 'rounds', r.id, 'ballots'));
            const map = {};
            snap.docs.forEach(d => {
              const data = d.data();
              map[data.voterPlayerId || d.id] = data;
            });
            return [r.id, map];
          } catch {
            return [r.id, {}];
          }
        })
      ).then((entries) => {
        const next = {};
        entries.forEach(([id, map]) => { next[id] = map; });
        setGmLockedBallots(next);
      });
    } else {
      setGmLockedBallots({});
    }
  }, [user, selectedSeasonId, rounds, isGM]);

  // =========================================================================
  // ACTIONS
  // =========================================================================
  async function handleSaveProfile(e) {
    e.preventDefault();
    if (!user || !season) return;
    const cleanName = profileName.trim();
    if (!cleanName) {
      notify('Please enter your player name.', 'error');
      return;
    }
    const existingList = season.players || [];
    const exists = existingList.some(p => p.uid === user.uid || p.id === user.uid);
    const updatedPlayers = exists
      ? existingList.map(p =>
          (p.uid === user.uid || p.id === user.uid)
            ? { ...p, name: cleanName, short: cleanName.slice(0, 10), emoji: profileEmoji }
            : p
        )
      : [
          ...existingList,
          {
            id: user.uid,
            uid: user.uid,
            email: user.email || '',
            name: cleanName,
            short: cleanName.slice(0, 10),
            emoji: profileEmoji,
            color: PALETTE[existingList.length % PALETTE.length]
          }
        ];

    await updateDoc(doc(db, 'seasons', season.id), { players: updatedPlayers });
    setShowProfileModal(false);
    notify(exists ? 'Profile updated!' : `Welcome to ${season.name}, ${cleanName}!`, 'success');
  }

  async function handleRemovePlayer(playerId) {
    if (!season || !isGM) return;
    const next = (season.players || []).filter(p => p.id !== playerId);
    await updateDoc(doc(db, 'seasons', season.id), { players: next });
    notify('Player removed from roster.', 'info');
  }

  async function handleCreateSeason(e) {
    e.preventDefault();
    if (!user || !newSeasonName.trim()) return;
    if (seasons.length > 0 && !isGM) {
      notify('Only the Gamemaster can create a new season.', 'error');
      return;
    }
    try {
      const gmName = myPlayer?.name || (user.displayName || 'Gamemaster').split(' ')[0];
      const gmEmoji = myPlayer?.emoji || '👑';
      const gmPlayer = {
        id: user.uid,
        uid: user.uid,
        email: user.email || '',
        name: gmName,
        short: gmName.slice(0, 10),
        emoji: gmEmoji,
        color: PALETTE[0]
      };

      const seasonRef = await addDoc(collection(db, 'seasons'), {
        name: newSeasonName.trim(),
        gamemasterUid: user.uid,
        players: [gmPlayer],
        promptQueue: [],
        createdAt: serverTimestamp()
      });

      const count = Math.max(1, Math.min(30, Number(newSeasonRounds) || 1));
      for (let i = 1; i <= count; i++) {
        await setDoc(doc(db, 'seasons', seasonRef.id, 'rounds', `round_${i}`), {
          number: i,
          title: `Round ${i}`,
          promptAuthorId: user.uid,
          prompt: `Round ${i} prompt (editable by Gamemaster)`,
          status: 'OPEN',
          magicBoy: { ...DEFAULT_MAGIC_BOY },
          playlistId: null,
          youtubeUrl: null,
          ytMusicUrl: null,
          playlistOrder: [],
          songs: [],
          suddenDeath: null
        });
      }

      setSelectedSeasonId(seasonRef.id);
      setShowNewSeasonModal(false);
      setActiveTab('gm');
      notify(`Created "${newSeasonName.trim()}" with ${count} rounds!`, 'success');
    } catch (err) {
      setErrorBanner(`Failed to create season: ${err.message}`);
    }
  }

  async function handleSaveSubmission(round) {
    if (!user || !season || round.status !== 'OPEN') return;
    const input = subInputs[round.id] || {};
    const existing = (round.songs || []).find(s => s.playerUid === user.uid || (myPlayer && s.playerId === myPlayer.id));
    const title = (input.title ?? existing?.title ?? '').trim();
    const url = (input.url ?? existing?.url ?? '').trim();
    const videoId = extractYouTubeId(url);
    if (!title) { notify('Please enter a song title.', 'error'); return; }
    if (!videoId) { notify('Please paste a valid YouTube or YouTube Music link.', 'error'); return; }

    const { exactMatch } = checkSubmissionDuplicate(round.id, title, url);
    if (exactMatch) {
      notify('Warning: this song has already been submitted.', 'error');
      return;
    }

    const playerId = myPlayer?.id || user.uid;
    const others = (round.songs || []).filter(s => s.playerUid !== user.uid && s.playerId !== playerId);
    const cleanUrl = cleanYouTubeUrl(url, videoId);
    const nextSongs = [...others, {
      id: existing?.id || `${round.id}_${user.uid.slice(0, 8)}`,
      playerId,
      playerUid: user.uid,
      title,
      url: cleanUrl,
      videoId
    }];
    await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), { songs: nextSongs });
    notify(`Saved "${title}" for Round ${round.number}!`, 'success');
  }

  async function handleStartRound(round, skipYouTube = false) {
    if (!season || !isGM) return;
    if ((round.songs || []).length < 2) {
      notify('Need at least 2 submitted songs before starting a round.', 'error');
      return;
    }
    try {
      let pl = null;
      if (!skipYouTube) {
        let token = ytToken;
        if (!token) {
          const authRes = await signInGamemasterWithYouTube();
          token = authRes.youtubeAccessToken;
          setYtToken(token);
        }
        notify('Creating randomized public YouTube & YT Music playlists...');
        pl = await createRandomizedYouTubePlaylist({
          accessToken: token,
          title: `${season.name} — R${round.number}: ${round.title}`,
          description: `Prompt: ${round.prompt}`,
          songs: round.songs || []
        });
      } else {
        const shuffled = shuffleArray(round.songs || []);
        const ids = shuffled.map(s => s.videoId).filter(Boolean);
        pl = {
          playlistId: null,
          youtubeUrl: ids.length ? `https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}` : null,
          ytMusicUrl: ids.length ? `https://www.youtube.com/watch_videos?video_ids=${ids.join(',')}` : null,
          playlistOrder: shuffled.map(s => s.id)
        };
      }
      await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), {
        status: 'VOTING',
        playlistId: pl.playlistId,
        youtubeUrl: pl.youtubeUrl,
        ytMusicUrl: pl.ytMusicUrl,
        playlistOrder: pl.playlistOrder
      });
      setActiveRoundId(round.id);
      notify(`Round ${round.number} started! Edits locked & playlists published.`, 'success');
    } catch (err) {
      setYtToken(null);
      setErrorBanner(`YouTube playlist error: ${err.message} — Make sure you check the "Manage your YouTube account" box on the Google permission popup. (You can also use "Start (No API)" to open voting immediately.)`);
    }
  }

  async function handleRevealRound(round) {
    if (!isGM) return;
    await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), { status: 'REVEALED' });
    setActiveTab('results');
    notify(`Round ${round.number} results revealed!`, 'success');
  }

  async function handleUpdateRoundField(round, patch) {
    if (!isGM) return;
    await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), patch);
  }

  async function handleAddRound() {
    if (!season || !isGM) return;
    const num = rounds.length + 1;
    await setDoc(doc(db, 'seasons', season.id, 'rounds', `round_${Date.now()}`), {
      number: num,
      title: `Round ${num}`,
      promptAuthorId: user.uid,
      prompt: 'Enter prompt description...',
      status: 'OPEN',
      magicBoy: { ...DEFAULT_MAGIC_BOY },
      playlistId: null,
      youtubeUrl: null,
      ytMusicUrl: null,
      playlistOrder: [],
      songs: [],
      suddenDeath: null
    });
    notify(`Added Round ${num}.`, 'success');
  }

  async function handleDeleteRound(round) {
    if (!season || !isGM || !round) return;
    try {
      const ballotSnap = await getDocs(collection(db, 'seasons', season.id, 'rounds', round.id, 'ballots'));
      await Promise.all(ballotSnap.docs.map(d => deleteDoc(d.ref)));
      await deleteDoc(doc(db, 'seasons', season.id, 'rounds', round.id));
      if (activeRoundId === round.id) setActiveRoundId('');
      setPendingDeleteRound(null);
      notify(`Deleted Round ${round.number} ("${round.title}"). All points from it have been removed.`, 'info');
    } catch (err) {
      setErrorBanner(`Failed to delete round: ${err.message}`);
    }
  }

  async function handleSubmitBallot() {
    if (!activeRound || !user || !season) return;
    const songs = activeRound.songs || [];
    const missing = songs.filter(s => !isOwnSong(s) && draftBallot[s.id] === undefined);
    if (missing.length > 0) {
      notify(`Score all other songs first (${missing.length} remaining).`, 'error');
      return;
    }
    const finalScores = { ...draftBallot };
    songs.forEach(s => {
      if (isOwnSong(s)) finalScores[s.id] = 'X';
    });
    const cleanManner = voteManner.trim();
    await setDoc(doc(db, 'seasons', season.id, 'rounds', activeRound.id, 'ballots', user.uid), {
      voterUid: user.uid,
      voterPlayerId: myPlayer?.id || user.uid,
      voterName: myPlayer?.name || user.displayName || user.email,
      manner: cleanManner,
      scores: finalScores,
      submittedAt: new Date().toISOString()
    });
    const existingVoted = activeRound.votedUids || [];
    const nextVotedSet = new Set([...existingVoted, user.uid]);
    const participants = getRoundParticipants(activeRound);
    const allParticipantsVoted =
      participants.length > 0 &&
      participants.every(p => nextVotedSet.has(p.uid) || nextVotedSet.has(p.id));

    const nextManners = { ...(activeRound.voterManners || {}), [user.uid]: cleanManner };
    const roundUpdate = allParticipantsVoted
      ? { votedUids: arrayUnion(user.uid), voterManners: nextManners, status: 'LOCKED', allVotedAt: new Date().toISOString() }
      : { votedUids: arrayUnion(user.uid), voterManners: nextManners };

    await updateDoc(doc(db, 'seasons', season.id, 'rounds', activeRound.id), roundUpdate).catch(() => {});
    const wasResubmit = Boolean(mySubmittedBallot);
    setDraftBallot(finalScores);
    setMySubmittedBallot(finalScores);
    setIsEditingBallot(false);
    if (allParticipantsVoted) {
      notify(`All votes are in! Round ${activeRound.number} is now locked for the Gamemaster to check for ties & reveal.`, 'success');
    } else {
      notify(wasResubmit ? 'Updated ballot saved and locked in!' : 'Ballot submitted and locked in!', 'success');
    }
  }

  async function handleLaunchSuddenDeathForRound(roundId, tiedIds) {
    const uniqueTied = [...new Set(tiedIds)].filter(Boolean);
    if (!roundId || uniqueTied.length < 2) {
      notify('Pick a round and at least two different tied players.', 'error');
      return;
    }
    await updateDoc(doc(db, 'seasons', season.id, 'rounds', roundId), {
      status: 'TIEBREAKER',
      suddenDeath: {
        roundId,
        tiedPlayerIds: uniqueTied,
        submissions: {},
        votes: {},
        status: 'SUBMITTING',
        winnerId: null,
        arbiterUsed: false
      }
    });
    setActiveRoundId(roundId);
    setActiveTab('vote');
    notify(`Tiebreaker launched! Scores stay hidden until Sudden Death finishes.`, 'success');
  }

  async function handleLaunchSuddenDeath() {
    const targetId = sdForm.roundId || activeRound?.id;
    const p1 = sdForm.p1 || season?.players?.[0]?.id;
    const p2 = sdForm.p2 || season?.players?.[1]?.id;
    return handleLaunchSuddenDeathForRound(targetId, [p1, p2]);
  }

  async function handleSubmitSdSong(round) {
    if (!myPlayer || !sdSongInput.title.trim() || !sdSongInput.url.trim()) {
      notify('Enter a song title and YouTube URL.', 'error');
      return;
    }
    const sd = { ...round.suddenDeath };
    const vid = extractYouTubeId(sdSongInput.url.trim());
    if (!vid) { notify('Please paste a valid YouTube or YouTube Music URL.', 'error'); return; }
    sd.submissions = {
      ...(sd.submissions || {}),
      [myPlayer.id]: { title: sdSongInput.title.trim(), url: cleanYouTubeUrl(sdSongInput.url.trim(), vid), videoId: vid }
    };
    if (Object.keys(sd.submissions).length >= (sd.tiedPlayerIds || []).length) {
      sd.status = 'VOTING';
    }
    await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), { suddenDeath: sd });
    setSdSongInput({ title: '', url: '' });
    notify(sd.status === 'VOTING' ? 'All tiebreaker songs are in! Sudden Death voting is now open.' : 'Sudden Death song saved!', 'success');
  }

  async function handleVoteSd(round, pickPlayerId) {
    if (!myPlayer) return;
    const sd = { ...round.suddenDeath };
    sd.votes = { ...(sd.votes || {}), [myPlayer.id]: pickPlayerId };

    // Check if all non-tied round participants have now voted in Sudden Death
    const participants = getRoundParticipants(round);
    const eligibleVoters = participants.filter(p => !sd.tiedPlayerIds.includes(p.id) && !sd.tiedPlayerIds.includes(p.uid));
    const allSdVoted = eligibleVoters.length > 0 && eligibleVoters.every(p => Boolean(sd.votes[p.id]));

    if (allSdVoted) {
      const counts = {};
      sd.tiedPlayerIds.forEach(id => { counts[id] = 0; });
      Object.values(sd.votes).forEach(pid => { if (counts[pid] !== undefined) counts[pid] += 1; });
      const maxV = Math.max(...Object.values(counts));
      const winners = sd.tiedPlayerIds.filter(id => counts[id] === maxV);
      if (winners.length === 1) {
        sd.winnerId = winners[0];
        sd.arbiterUsed = false;
        sd.status = 'RESOLVED';
        await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), {
          suddenDeath: sd,
          status: 'REVEALED',
          autoRevealedAt: new Date().toISOString()
        });
        notify(`Tiebreaker complete! ${resolvePlayer(sd.winnerId).name} wins Round ${round.number} — full scores revealed!`, 'success');
        return;
      } else {
        sd.status = 'ARBITER_NEEDED';
      }
    }

    await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), { suddenDeath: sd });
    notify(sd.status === 'ARBITER_NEEDED' ? 'Sudden Death tied! Waiting on Gamemaster to record Neutral Arbiter decision.' : 'Sudden Death vote recorded!', 'success');
  }

  async function handleResolveSd(round, forcedWinnerId = null, arbiterUsed = false) {
    const sd = { ...round.suddenDeath };
    if (forcedWinnerId) {
      sd.winnerId = forcedWinnerId;
      sd.arbiterUsed = arbiterUsed;
    } else {
      const counts = {};
      sd.tiedPlayerIds.forEach(id => { counts[id] = 0; });
      Object.values(sd.votes || {}).forEach(pid => { if (counts[pid] !== undefined) counts[pid] += 1; });
      const maxV = Math.max(...Object.values(counts));
      const winners = sd.tiedPlayerIds.filter(id => counts[id] === maxV);
      sd.winnerId = winners[0];
      sd.arbiterUsed = winners.length > 1;
    }
    sd.status = 'RESOLVED';
    await updateDoc(doc(db, 'seasons', season.id, 'rounds', round.id), {
      suddenDeath: sd,
      status: 'REVEALED'
    });
    notify(`Round ${round.number} resolved & revealed! Winner: ${resolvePlayer(sd.winnerId).name}`, 'success');
  }

  const seasonStandings = useMemo(() => {
    if (!season) return [];
    const board = {};
    (season.players || []).forEach(p => {
      board[p.id] = { player: { emoji: '🎧', ...p }, wins: 0, points: 0, roundsPlayed: 0 };
    });
    rounds.filter(r => r.status === 'REVEALED').forEach(r => {
      const stats = computeRoundStats(r, allRevealedBallots[r.id]);
      (r.songs || []).forEach(s => {
        const key = board[s.playerId] ? s.playerId : board[s.playerUid] ? s.playerUid : null;
        if (!key) return;
        board[key].points += stats.songTotals[s.id] || 0;
        board[key].roundsPlayed += 1;
      });
      if (stats.winningSongs.length === 1) {
        const ws = stats.winningSongs[0];
        const key = board[ws.playerId] ? ws.playerId : board[ws.playerUid] ? ws.playerUid : null;
        if (key) board[key].wins += 1;
      } else if (r.suddenDeath?.status === 'RESOLVED' && board[r.suddenDeath.winnerId]) {
        board[r.suddenDeath.winnerId].wins += 1;
      }
    });
    return Object.values(board).sort((a, b) => b.wins - a.wins || b.points - a.points);
  }, [season, rounds, allRevealedBallots]);

  function copyDiscordRecap(round) {
    const stats = computeRoundStats(round, allRevealedBallots[round.id]);
    const ranked = [...(round.songs || [])].sort((a, b) => (stats.songTotals[b.id] || 0) - (stats.songTotals[a.id] || 0));
    const lines = [
      `🎧 **${season?.name} — Round ${round.number}: ${round.title}**`,
      `> *Prompt (${resolvePlayer(round.promptAuthorId).name}):* ${round.prompt}`,
      ''
    ];
    if (round.status === 'REVEALED') {
      ranked.forEach((s, i) => lines.push(`${i + 1}. **${stats.songTotals[s.id]} pts** — *${s.title}* (${resolvePlayer(s.playerId).name})`));
    } else {
      lines.push('🗳️ **Voting is OPEN!** Listen to the randomized playlist and submit your ballot.');
    }
    if (round.youtubeUrl) lines.push('', `▶️ YouTube: ${round.youtubeUrl}`, `🎵 YouTube Music: ${round.ytMusicUrl}`);
    navigator.clipboard?.writeText(lines.join('\n')).then(() => notify('Copied Discord recap!', 'success'));
  }

  const navItems = [
    { id: 'vote', label: 'Vote', icon: Vote },
    { id: 'submit', label: 'Submit', icon: Music },
    { id: 'results', label: 'Results', icon: BarChart3 },
    ...(isGM ? [{ id: 'gm', label: 'GM', icon: Crown }] : [])
  ];

  // =========================================================================
  // RENDER
  // =========================================================================
  if (!authReady) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Loading Playlist Game...</div>;
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111827] border border-[#243047] rounded-2xl p-8 text-center space-y-5 shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center mx-auto">
            <Disc3 className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-extrabold text-white">Playlist Game</h1>
          <p className="text-sm text-slate-400">Sign in with Google to set your player profile, submit songs, vote on weekly playlists, and view season standings.</p>
          <button onClick={signInPlayer} className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm transition-colors">
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col pb-20 md:pb-0">
      {/* Clean Responsive Header (Zero Overlap on Mobile!) */}
      <header className="sticky top-0 z-30 border-b border-[#243047] bg-[#0b0f19]/95 backdrop-blur">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
          {/* Left: Brand + Season Switcher */}
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center shrink-0">
              <Disc3 className="w-4 h-4 text-white" />
            </div>
            <span className="font-bold text-sm sm:text-base truncate hidden sm:inline">Playlist Game</span>
            {seasons.length > 0 && (
              <select
                value={selectedSeasonId}
                onChange={(e) => setSelectedSeasonId(e.target.value)}
                aria-label="Select Season"
                className="bg-[#111827] border border-[#243047] rounded-lg px-2 py-1 text-xs font-semibold text-violet-200 max-w-[145px] sm:max-w-[200px] truncate focus:outline-none"
              >
                {seasons.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
          </div>

          {/* Center: Desktop Nav */}
          <nav className="hidden md:flex items-center gap-1 bg-[#111827] p-1 rounded-xl border border-[#243047]">
            {navItems.map(t => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    activeTab === t.id ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white hover:bg-[#1a2335]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              );
            })}
          </nav>

          {/* Right: Profile Edit Chip + Sign Out */}
          <div className="flex items-center gap-1.5 shrink-0">
            {season && (
              <button
                onClick={() => {
                  setProfileName(myPlayer?.name || (user.displayName || '').split(' ')[0] || '');
                  setProfileEmoji(myPlayer?.emoji || '🎧');
                  setShowProfileModal(true);
                }}
                title="Edit your player name & emoji"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#111827] hover:bg-[#1a2335] border border-[#243047] text-xs font-semibold text-slate-100 max-w-[130px] sm:max-w-[180px]"
              >
                <span className="text-sm leading-none">{myPlayer?.emoji || '🎧'}</span>
                <span className="truncate">{myPlayer?.name || 'Set Name'}</span>
                <Edit3 className="w-3 h-3 text-slate-400 shrink-0" />
              </button>
            )}
            <button onClick={logout} className="p-2 rounded-lg text-slate-400 hover:text-white" title="Sign out">
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Navigation Bar (Clean, Never Overlaps) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0b0f19]/95 backdrop-blur border-t border-[#243047] px-2 py-1.5">
        <div className={`grid ${navItems.length === 4 ? 'grid-cols-4' : 'grid-cols-3'} gap-1`}>
          {navItems.map(t => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'bg-violet-600/20 text-violet-300' : 'text-slate-400'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <main className="max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5 flex-1">
        {errorBanner && (
          <div className="p-4 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-center justify-between gap-2">
            <span>{errorBanner}</span>
            <button onClick={() => setErrorBanner('')} className="text-rose-300 underline shrink-0">Dismiss</button>
          </div>
        )}

        {/* First-Run Empty State (0 seasons) */}
        {seasons.length === 0 ? (
          <div className="max-w-lg mx-auto my-12 p-8 rounded-2xl bg-[#111827] border border-[#243047] text-center space-y-4">
            <Crown className="w-10 h-10 text-amber-400 mx-auto" />
            <h2 className="text-xl font-extrabold text-white">Welcome to Playlist Game!</h2>
            <p className="text-sm text-slate-400">
              Create your first season to get started—you’ll be assigned as Gamemaster, and players will set their own name &amp; emoji when they sign in.
            </p>
            <button
              onClick={() => setShowNewSeasonModal(true)}
              className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" /> Create First Season
            </button>
          </div>
        ) : (
          <>
            {/* TAB 1: VOTE & PLAY */}
            {activeTab === 'vote' && activeRound && (
              <div className="space-y-4">
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {rounds.map(r => (
                    <button
                      key={r.id}
                      onClick={() => setActiveRoundId(r.id)}
                      className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${
                        r.id === activeRound.id ? 'bg-violet-600/20 border-violet-500 text-violet-100' : 'bg-[#111827] border-[#243047] text-slate-400'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${r.status === 'VOTING' ? 'bg-emerald-400' : r.status === 'LOCKED' ? 'bg-amber-400' : r.status === 'TIEBREAKER' ? 'bg-fuchsia-400' : r.status === 'REVEALED' ? 'bg-violet-400' : 'bg-slate-500'}`} />
                      R{r.number}: {r.title}
                      {r.suddenDeath && <span className="text-amber-400">⚡</span>}
                    </button>
                  ))}
                </div>

                <div className="p-5 rounded-2xl bg-[#111827] border border-[#243047] flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold uppercase bg-violet-500/20 text-violet-300">{activeRound.status}</span>
                      <span className="text-xs text-slate-400">
                        Prompt by <strong className="text-slate-200">{resolvePlayer(activeRound.promptAuthorId).emoji} {resolvePlayer(activeRound.promptAuthorId).name}</strong>
                      </span>
                      {activeRound.magicBoy?.enabled && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/30">
                          ✨ Magic Boy (+{activeRound.magicBoy.bonusFirst}/+{activeRound.magicBoy.bonusSecond}/+{activeRound.magicBoy.bonusThird})
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl font-extrabold text-white">Round {activeRound.number}: {activeRound.title}</h2>
                    <p className="text-sm text-slate-300">{activeRound.prompt}</p>
                  </div>
                  {activeRound.youtubeUrl && (
                    <div className="flex flex-wrap gap-2">
                      <a href={activeRound.youtubeUrl} target="_blank" rel="noreferrer" className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5">
                        <Youtube className="w-4 h-4" /> YouTube
                      </a>
                      <a href={activeRound.ytMusicUrl} target="_blank" rel="noreferrer" className="px-3.5 py-2 rounded-xl bg-[#1a2335] border border-[#243047] text-white text-xs font-semibold flex items-center gap-1.5">
                        <Music className="w-4 h-4 text-rose-400" /> YT Music
                      </a>
                      <button onClick={() => copyDiscordRecap(activeRound)} className="px-3 py-2 rounded-xl bg-[#1a2335] border border-[#243047] text-slate-300 hover:text-white text-xs">
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* LOCKED State Banner (All votes in — GM checks for ties while scores stay hidden) */}
                {activeRound.status === 'LOCKED' && (() => {
                  const lockedStats = isGM ? computeRoundStats(activeRound, gmLockedBallots[activeRound.id]) : null;
                  const tiedIds = lockedStats ? lockedStats.winningSongs.map(s => s.playerId || s.playerUid) : [];
                  return (
                    <div className="p-5 rounded-2xl bg-amber-950/30 border border-amber-500/40 space-y-3">
                      <div className="flex items-start gap-3">
                        <Lock className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
                        <div className="flex-1">
                          <p className="font-bold text-sm text-amber-200">All Votes Are In — Voting Locked!</p>
                          <p className="text-xs text-amber-200/80 mt-0.5">
                            {isGM
                              ? 'Scores are still hidden from players. Review the tie check below to either reveal results or launch a Sudden Death tiebreaker.'
                              : 'Scores stay hidden while the Gamemaster checks for ties and reveals results.'}
                          </p>
                        </div>
                      </div>
                      {isGM && lockedStats && (
                        <div className="pt-3 border-t border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          {lockedStats.isTie ? (
                            <>
                              <p className="text-xs font-bold text-amber-300">
                                ⚠️ TIE DETECTED ({lockedStats.maxPts} pts): {tiedIds.map(id => `${resolvePlayer(id).emoji} ${resolvePlayer(id).name}`).join(' vs ')}
                              </p>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  onClick={() => handleLaunchSuddenDeathForRound(activeRound.id, tiedIds)}
                                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-amber-950 text-xs font-bold flex items-center gap-1.5"
                                >
                                  <Zap className="w-3.5 h-3.5" /> Launch Tiebreaker (Keep Scores Hidden)
                                </button>
                                <button
                                  onClick={() => handleRevealRound(activeRound)}
                                  className="px-3 py-2 rounded-xl bg-[#1a2335] border border-[#243047] text-slate-300 text-xs font-semibold"
                                >
                                  Reveal Anyway
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <p className="text-xs font-bold text-emerald-300">
                                ✅ No tie! Clear Winner: {lockedStats.winningSongs[0] ? `${resolvePlayer(lockedStats.winningSongs[0].playerId).emoji} ${resolvePlayer(lockedStats.winningSongs[0].playerId).name} ("${lockedStats.winningSongs[0].title}" — ${lockedStats.maxPts} pts)` : 'Ready to reveal'}
                              </p>
                              <button
                                onClick={() => handleRevealRound(activeRound)}
                                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5" /> Reveal Results &amp; Announce Winner
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Sudden Death / Tiebreaker Card (Scores remain hidden while status === 'TIEBREAKER') */}
                {activeRound.suddenDeath && (() => {
                  const sd = activeRound.suddenDeath;
                  const isTied = myPlayer && (sd.tiedPlayerIds.includes(myPlayer.id) || sd.tiedPlayerIds.includes(myPlayer.uid));
                  const participants = getRoundParticipants(activeRound);
                  const eligibleVoters = participants.filter(p => !sd.tiedPlayerIds.includes(p.id) && !sd.tiedPlayerIds.includes(p.uid));
                  const sdVotedPlayers = eligibleVoters.filter(p => Boolean(sd.votes?.[p.id]));
                  const sdMissingVoters = eligibleVoters.filter(p => !sd.votes?.[p.id]);
                  return (
                    <div className="p-5 rounded-2xl bg-fuchsia-950/30 border border-fuchsia-500/40 space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <span className="font-bold text-sm text-fuchsia-200 flex items-center gap-2">
                            <Zap className="w-4 h-4 text-amber-400" /> Round {activeRound.number} Tiebreaker: {sd.tiedPlayerIds.map(id => `${resolvePlayer(id).emoji} ${resolvePlayer(id).name}`).join(' vs ')}
                          </span>
                          {activeRound.status === 'TIEBREAKER' && (
                            <p className="text-xs text-fuchsia-200/75 mt-0.5">There is a tie in this round! Regular scores stay hidden until Sudden Death is decided.</p>
                          )}
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-fuchsia-500/20 text-fuchsia-200 border border-fuchsia-500/35">{sd.status}</span>
                      </div>

                      {sd.status === 'SUBMITTING' && (
                        isTied ? (
                          <div className="space-y-2">
                            <p className="text-xs font-semibold text-amber-300">You are tied! Submit one unrestricted Sudden Death song below ({Object.keys(sd.submissions || {}).length}/{sd.tiedPlayerIds.length} submitted):</p>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input value={sdSongInput.title} onChange={e => setSdSongInput(p => ({ ...p, title: e.target.value }))} placeholder="Song Title" className="px-3 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-xs text-white" />
                              <input value={sdSongInput.url} onChange={e => setSdSongInput(p => ({ ...p, url: e.target.value }))} placeholder="YouTube URL" className="px-3 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-xs text-white" />
                              <button onClick={() => handleSubmitSdSong(activeRound)} className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-amber-950 font-bold text-xs">
                                {sd.submissions?.[myPlayer.id] ? 'Update Tiebreaker Song' : 'Submit Tiebreaker Song'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-300">
                            Waiting on tied players to submit their Sudden Death songs ({Object.keys(sd.submissions || {}).length}/{sd.tiedPlayerIds.length} received). Voting will open automatically once all tied songs are in.
                          </p>
                        )
                      )}

                      {sd.status === 'VOTING' && (
                        <div className="space-y-3">
                          {isTied ? (
                            <p className="text-xs text-amber-200">Tied players do not vote in Sudden Death. Waiting on non-tied players ({sdVotedPlayers.length}/{eligibleVoters.length} voted).</p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {sd.tiedPlayerIds.map((pid, idx) => {
                                const sub = sd.submissions?.[pid];
                                const picked = sd.votes?.[myPlayer?.id] === pid;
                                const cleanUrl = cleanYouTubeUrl(sub?.url, sub?.videoId);
                                return (
                                  <div key={pid} className={`p-3 rounded-xl bg-[#0b0f19] border ${picked ? 'border-amber-400' : 'border-[#243047]'} flex items-center justify-between gap-2`}>
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      {sub?.videoId && (
                                        <a href={cleanUrl} target="_blank" rel="noreferrer" className="w-12 h-8 rounded overflow-hidden shrink-0 block">
                                          <img src={`https://i.ytimg.com/vi/${sub.videoId}/hqdefault.jpg`} alt={sub.title} className="w-full h-full object-cover" />
                                        </a>
                                      )}
                                      <div className="min-w-0">
                                        <p className="text-[10px] text-slate-400 uppercase font-bold">Contender {idx + 1}</p>
                                        <a href={cleanUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-white hover:underline truncate block">{sub?.title}</a>
                                      </div>
                                    </div>
                                    <button onClick={() => handleVoteSd(activeRound, pid)} className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 ${picked ? 'bg-amber-500 text-amber-950' : 'bg-violet-600 hover:bg-violet-500 text-white'}`}>
                                      {picked ? 'Voted' : 'Vote'}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          <p className="text-[11px] text-slate-400">
                            Tiebreaker votes: <strong className="text-emerald-300">{sdVotedPlayers.length}/{eligibleVoters.length}</strong>
                            {sdMissingVoters.length > 0 ? ` • Waiting on: ${sdMissingVoters.map(p => p.name).join(', ')}` : ''}
                          </p>
                        </div>
                      )}

                      {sd.status === 'ARBITER_NEEDED' && (
                        <div className="p-3 rounded-xl bg-amber-950/50 border border-amber-500/40 space-y-2">
                          <p className="text-xs font-bold text-amber-200">Sudden Death itself tied! Neutral Arbiter decision required.</p>
                          {isGM && (
                            <div className="flex flex-wrap gap-2">
                              {sd.tiedPlayerIds.map(pid => (
                                <button key={pid} onClick={() => handleResolveSd(activeRound, pid, true)} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-amber-950 text-xs font-bold">
                                  Arbiter Picks {resolvePlayer(pid).name} &amp; Reveal
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {sd.status === 'RESOLVED' && (
                        <p className="text-sm font-bold text-emerald-300">
                          🏆 Sudden Death Winner: {resolvePlayer(sd.winnerId).emoji} {resolvePlayer(sd.winnerId).name}{sd.arbiterUsed ? ' (Neutral Arbiter Decision)' : ''}
                        </p>
                      )}
                    </div>
                  );
                })()}

                {activeRound.status === 'VOTING' && (() => {
                  const votedSet = new Set(activeRound.votedUids || []);
                  if (mySubmittedBallot) votedSet.add(user.uid);
                  const participants = getRoundParticipants(activeRound);
                  const hasVoted = (p) => votedSet.has(p.uid) || votedSet.has(p.id);
                  const votedPlayers = participants.filter(hasVoted);
                  const missingVoters = participants.filter(p => !hasVoted(p));
                  return (
                    <div className="p-4 rounded-2xl bg-[#111827] border border-[#243047] grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 mb-2">Voted ({votedPlayers.length}/{participants.length})</p>
                        <div className="flex flex-wrap gap-1.5">
                          {votedPlayers.length ? votedPlayers.map(p => {
                            const manner = (activeRound.voterManners && (activeRound.voterManners[p.uid] || activeRound.voterManners[p.id])) || '';
                            const tooltipText = manner ? `${p.name} submitted ${manner}` : `${p.name} submitted their vote`;
                            return (
                              <span
                                key={p.id}
                                title={tooltipText}
                                tabIndex={0}
                                className="relative group px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs font-semibold cursor-help inline-flex items-center gap-1"
                              >
                                {p.emoji || '🎧'} {p.name}
                                <span className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition-opacity absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2.5 py-1 rounded-lg bg-[#0b0f19] border border-violet-500/50 text-[11px] font-medium text-violet-100 whitespace-nowrap shadow-xl z-20">
                                  {tooltipText}
                                </span>
                              </span>
                            );
                          }) : <span className="text-xs text-slate-500">No ballots submitted yet.</span>}
                        </div>
                      </div>
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400 mb-2">Still Needs to Vote ({missingVoters.length})</p>
                        <div className="flex flex-wrap gap-1.5">
                          {missingVoters.length ? missingVoters.map(p => (
                            <span key={p.id} className="px-2.5 py-1 rounded-lg bg-[#1a2335] border border-[#243047] text-slate-300 text-xs font-semibold">
                              {p.emoji || '🎧'} {p.name}
                            </span>
                          )) : <span className="text-xs text-emerald-300 font-semibold">All ballots are in!</span>}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {activeRound.status === 'REVEALED' && (() => {
                  const stats = computeRoundStats(activeRound, allRevealedBallots[activeRound.id]);
                  const sd = activeRound.suddenDeath;
                  return (
                    <div className="p-5 rounded-2xl bg-gradient-to-r from-emerald-950/60 via-[#111827] to-violet-950/50 border border-emerald-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0">
                          <Trophy className="w-5 h-5 text-amber-400" />
                        </div>
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                            {activeRound.autoRevealedAt ? 'All Votes Submitted — Round Auto-Revealed!' : 'Round Complete — Winner Announced'}
                          </p>
                          <h3 className="text-base sm:text-lg font-extrabold text-white mt-0.5">
                            {sd?.status === 'RESOLVED'
                              ? `${resolvePlayer(sd.winnerId).emoji} ${resolvePlayer(sd.winnerId).name} wins via Sudden Death!`
                              : stats.isTie
                                ? `TIE (${stats.maxPts} pts): ${stats.winningSongs.map(s => `${resolvePlayer(s.playerId).emoji} ${resolvePlayer(s.playerId).name}`).join(' vs ')} — Sudden Death!`
                                : stats.winningSongs.length === 1
                                  ? `${resolvePlayer(stats.winningSongs[0].playerId).emoji} ${resolvePlayer(stats.winningSongs[0].playerId).name} wins with "${stats.winningSongs[0].title}" (${stats.maxPts} pts)`
                                  : 'Results revealed — check the full breakdown below.'}
                          </h3>
                        </div>
                      </div>
                      <button
                        onClick={() => setActiveTab('results')}
                        className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold shrink-0"
                      >
                        View Full Matrix &amp; Scoreboard
                      </button>
                    </div>
                  );
                })()}

                {mySubmittedBallot && !isEditingBallot ? (
                  <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-sm text-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                      <span>
                        {activeRound.status === 'REVEALED'
                          ? 'Round finalized — your submitted ballot is permanently locked.'
                          : "You've already submitted your ballot for this round. Your locked scores are shown below."}
                      </span>
                    </div>
                    {activeRound.status === 'VOTING' && (
                      <button
                        onClick={() => {
                          setDraftBallot({ ...mySubmittedBallot });
                          setIsEditingBallot(true);
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-[#1a2335] hover:bg-slate-700 border border-emerald-500/40 text-emerald-200 text-xs font-semibold shrink-0 flex items-center gap-1.5"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Unlock to Change Votes
                      </button>
                    )}
                  </div>
                ) : activeRound.status === 'VOTING' && (
                  <div className="space-y-3 p-4 rounded-xl bg-[#111827] border border-[#243047]">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <label htmlFor="voteMannerInput" className="text-xs font-semibold text-violet-200 shrink-0">
                        In what manner are you submitting this vote?
                      </label>
                      <input
                        id="voteMannerInput"
                        type="text"
                        maxLength={40}
                        value={voteManner}
                        onChange={e => setVoteManner(e.target.value)}
                        placeholder="e.g., begrudgingly, triumphantly, enthusiastically..."
                        className="flex-1 px-3 py-1.5 rounded-lg bg-[#0b0f19] border border-[#243047] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#243047]/70">
                    <span className="text-xs text-slate-400">
                      {isEditingBallot ? 'Editing unlocked — adjust your scores and click Resubmit Ballot.' : '5 = 1st • 3 = 2nd • 2 = 3rd • 1 = Others • 0 = Heard Before • X = Own'}
                    </span>
                    <div className="flex gap-2">
                      {isEditingBallot && (
                        <button
                          onClick={() => {
                            setDraftBallot({ ...mySubmittedBallot });
                            setIsEditingBallot(false);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#1a2335] border border-[#243047] text-xs font-semibold text-slate-300"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        onClick={() => {
                          const next = { ...draftBallot };
                          (activeRound.songs || []).forEach(s => {
                            if (next[s.id] === undefined) next[s.id] = isOwnSong(s) ? 'X' : 1;
                          });
                          setDraftBallot(next);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#1a2335] border border-[#243047] text-xs font-semibold text-slate-200"
                      >
                        Fill Remaining with 1 pt
                      </button>
                      <button onClick={handleSubmitBallot} className="px-4 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold">
                        {isEditingBallot ? 'Resubmit Ballot' : 'Submit Ballot'}
                      </button>
                    </div>
                    </div>
                  </div>
                )}

                {activeRound.status === 'OPEN' ? (() => {
                  const submittedSongs = activeRound.songs || [];
                  const hasSubmitted = (p) => submittedSongs.some(s => s.playerUid === p.uid || s.playerId === p.id);
                  const mySub = submittedSongs.find(s => isOwnSong(s));
                  const submittedPlayers = (season.players || []).filter(hasSubmitted);
                  const waitingPlayers = (season.players || []).filter(p => !hasSubmitted(p));
                  return (
                    <div className="p-5 rounded-2xl bg-[#111827] border border-[#243047] space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <h3 className="font-bold text-base text-white flex items-center gap-2">
                            <Lock className="w-4 h-4 text-violet-400" /> Songs Hidden Until Round Starts
                          </h3>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Submissions stay hidden until the Gamemaster creates the randomized playlist and opens voting.
                          </p>
                        </div>
                        <button
                          onClick={() => setActiveTab('submit')}
                          className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold shrink-0"
                        >
                          {mySub ? 'Edit Your Submission' : 'Submit Your Song'}
                        </button>
                      </div>

                      {mySub && (
                        <div className="p-3 rounded-xl bg-violet-950/30 border border-violet-500/30 flex items-center gap-3">
                          {mySub.videoId && (
                            <a href={cleanYouTubeUrl(mySub.url, mySub.videoId)} target="_blank" rel="noreferrer" className="w-16 h-10 rounded-lg overflow-hidden shrink-0 block border border-[#243047]">
                              <img src={`https://i.ytimg.com/vi/${mySub.videoId}/hqdefault.jpg`} alt={mySub.title} className="w-full h-full object-cover" />
                            </a>
                          )}
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-violet-300">Your Submitted Song</p>
                            <p className="text-sm font-bold text-white truncate">{mySub.title}</p>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#243047]/70">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 mb-2">Submitted ({submittedPlayers.length})</p>
                          <div className="flex flex-wrap gap-1.5">
                            {submittedPlayers.length ? submittedPlayers.map(p => (
                              <span key={p.id} className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs font-semibold">
                                {p.emoji || '🎧'} {p.name}
                              </span>
                            )) : <span className="text-xs text-slate-500">No submissions yet.</span>}
                          </div>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400 mb-2">Still Needs to Submit ({waitingPlayers.length})</p>
                          <div className="flex flex-wrap gap-1.5">
                            {waitingPlayers.length ? waitingPlayers.map(p => (
                              <span key={p.id} className="px-2.5 py-1 rounded-lg bg-[#1a2335] border border-[#243047] text-slate-300 text-xs font-semibold">
                                {p.emoji || '🎧'} {p.name}
                              </span>
                            )) : <span className="text-xs text-emerald-300 font-semibold">Everyone is in! Ready to start.</span>}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })() : (
                <div className="space-y-2.5">
                  {getOrderedSongs(activeRound).map((song, idx) => {
                    const isOwn = isOwnSong(song);
                    const score = (mySubmittedBallot && !isEditingBallot ? mySubmittedBallot : draftBallot)[song.id];
                    const vid = song.videoId || extractYouTubeId(song.url);
                    const cleanHref = cleanYouTubeUrl(song.url, vid);
                    const canEdit = activeRound.status === 'VOTING' && (!mySubmittedBallot || isEditingBallot) && !isOwn;
                    const submitter = resolvePlayer(song.playerId || song.playerUid);
                    return (
                      <div key={song.id} className={`p-3.5 rounded-xl bg-[#111827] border ${isOwn ? 'border-violet-500/40' : 'border-[#243047]'} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="text-xs font-bold text-slate-500 w-5">{idx + 1}</span>
                          {vid && (
                            <a href={cleanHref} target="_blank" rel="noreferrer" title={`Watch ${song.title} on YouTube`} className="relative w-16 h-10 rounded-lg overflow-hidden shrink-0 group block border border-[#243047]">
                              <img src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`} alt={song.title} className="w-full h-full object-cover" />
                              <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <Play className="w-4 h-4 text-white fill-white" />
                              </span>
                            </a>
                          )}
                          <div className="min-w-0">
                            <a href={cleanHref} target="_blank" rel="noreferrer" className="font-semibold text-sm text-white hover:text-violet-300 truncate block">{song.title}</a>
                            <p className="text-xs text-slate-400">
                              {activeRound.status === 'REVEALED' ? `Submitted by ${submitter.emoji} ${submitter.name}` : isOwn ? 'Your submission (auto-marked X, 0 pts)' : 'Submitter hidden until reveal'}
                            </p>
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0 self-end sm:self-center">
                          {isOwn ? (
                            <span className="px-3 py-1.5 rounded-lg bg-violet-500/20 text-violet-300 text-xs font-bold">X (Own)</span>
                          ) : [5, 3, 2, 1, 0].map(pts => {
                            const bonus = getMagicBoyBonus(activeRound, myPlayer?.id || user.uid, pts);
                            const active = score === pts;
                            return (
                              <button
                                key={pts}
                                disabled={!canEdit}
                                onClick={() => {
                                  setDraftBallot(prev => {
                                    const next = { ...prev };
                                    if ([5, 3, 2].includes(pts)) {
                                      Object.keys(next).forEach(k => { if (k !== song.id && next[k] === pts) delete next[k]; });
                                    }
                                    next[song.id] = pts;
                                    return next;
                                  });
                                }}
                                className={`${bonus > 0 ? 'w-11' : 'w-9'} h-9 rounded-lg text-xs font-bold border flex flex-col items-center justify-center leading-none ${
                                  active ? 'bg-violet-600 border-violet-400 text-white' : 'bg-[#1a2335] border-[#243047] text-slate-300'
                                }`}
                              >
                                <span>{bonus > 0 ? pts + bonus : pts}</span>
                                {bonus > 0 && <span className="text-[9px] opacity-80">+{bonus}</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
                )}
              </div>
            )}

            {/* TAB 2: SUBMISSIONS */}
            {activeTab === 'submit' && (
              <div className="space-y-3">
                <h2 className="text-xl font-extrabold text-white">Your Season Submissions</h2>
                {rounds.map(r => {
                  const existing = (r.songs || []).find(s => s.playerUid === user.uid || (myPlayer && s.playerId === myPlayer.id));
                  const val = subInputs[r.id] || { title: existing?.title || '', url: existing?.url || '' };
                  const vid = extractYouTubeId(val.url);
                  const locked = r.status !== 'OPEN';
                  const { exactMatch, titleMatch } = !locked ? checkSubmissionDuplicate(r.id, val.title, val.url) : { exactMatch: null, titleMatch: null };
                  return (
                    <div key={r.id} className="p-4 rounded-2xl bg-[#111827] border border-[#243047] space-y-2.5">
                    <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                      <div className="lg:w-1/3 space-y-1">
                        <p className="text-xs font-bold text-violet-400">ROUND {r.number} • {r.status}</p>
                        <p className="font-bold text-sm text-white">{r.title}</p>
                        <p className="text-xs text-slate-400">{r.prompt}</p>
                        {!locked && (() => {
                          const subList = r.songs || [];
                          const missing = (season.players || []).filter(p => !subList.some(s => s.playerUid === p.uid || s.playerId === p.id));
                          return (
                            <p className="text-[11px] text-slate-400 pt-1">
                              <span className="text-emerald-400 font-semibold">{subList.length}/{(season.players || []).length} in</span>
                              {missing.length > 0 ? ` • Waiting on: ${missing.map(p => p.name).join(', ')}` : ' • Everyone submitted!'}
                            </p>
                          );
                        })()}
                      </div>
                      <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        {vid && (
                          <a href={cleanYouTubeUrl(val.url, vid)} target="_blank" rel="noreferrer" title="Open on YouTube" className="relative w-16 h-10 rounded-lg overflow-hidden shrink-0 hidden sm:block group border border-[#243047]">
                            <img src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`} alt="thumb" className="w-full h-full object-cover" />
                            <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                              <Play className="w-3.5 h-3.5 text-white fill-white" />
                            </span>
                          </a>
                        )}
                        {locked ? (
                          <div className="flex-1 p-2.5 rounded-xl bg-[#0b0f19] border border-[#243047] flex items-center justify-between text-xs">
                            <span>{existing ? existing.title : 'No song submitted'}</span>
                            <Lock className="w-4 h-4 text-slate-500" />
                          </div>
                        ) : (
                          <>
                            <input
                              value={val.title}
                              onChange={e => setSubInputs(p => ({ ...p, [r.id]: { ...val, title: e.target.value } }))}
                              placeholder="Song Title"
                              className="flex-1 px-3 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-xs text-white"
                            />
                            <input
                              value={val.url}
                              onChange={e => setSubInputs(p => ({ ...p, [r.id]: { ...val, url: e.target.value } }))}
                              placeholder="YouTube or YT Music URL"
                              className="flex-1 px-3 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-xs text-white"
                            />
                            <button
                              onClick={() => handleSaveSubmission(r)}
                              className={`px-4 py-2 rounded-xl text-white text-xs font-semibold ${exactMatch ? 'bg-rose-700 hover:bg-rose-600' : 'bg-violet-600 hover:bg-violet-500'}`}
                            >
                              {existing ? 'Update' : 'Save'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {!locked && exactMatch && (
                      <div className="px-3.5 py-2 rounded-xl bg-rose-950/60 border border-rose-500/50 text-rose-200 text-xs font-semibold flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                        <span>
                          Warning: this song has already been submitted
                          {exactMatch.seasonId !== selectedSeasonId ? ` (${exactMatch.seasonName}, Round ${exactMatch.roundNumber})` : ''}.
                        </span>
                      </div>
                    )}
                    {!locked && !exactMatch && titleMatch && (
                      <div className="px-3.5 py-2 rounded-xl bg-amber-950/50 border border-amber-500/50 text-amber-200 text-xs font-semibold flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          Warning: a song with that name has already been submitted — this song may have been played before under a different YouTube link
                          {titleMatch.seasonId !== selectedSeasonId ? ` (${titleMatch.seasonName}, Round ${titleMatch.roundNumber})` : ''}.
                        </span>
                      </div>
                    )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* TAB 3: RESULTS & STATS */}
            {activeTab === 'results' && (
              <div className="space-y-6">
                <div className="rounded-2xl bg-[#111827] border border-[#243047] overflow-hidden">
                  <div className="p-4 border-b border-[#243047] flex items-center justify-between">
                    <h2 className="font-bold text-base text-white flex items-center gap-2"><Trophy className="w-4 h-4 text-amber-400" /> Season Scoreboard</h2>
                    <span className="text-xs text-slate-400">Wins → Aggregate Points</span>
                  </div>
                  <table className="w-full text-left border-collapse text-sm">
                    <thead className="bg-[#1a2335] text-[11px] uppercase text-slate-400">
                      <tr>
                        <th className="py-2 px-4">#</th>
                        <th className="py-2 px-4">Player</th>
                        <th className="py-2 px-4 text-right">Wins</th>
                        <th className="py-2 px-4 text-right">Points</th>
                      </tr>
                    </thead>
                    <tbody>
                      {seasonStandings.map((row, idx) => (
                        <tr key={row.player.id} className="border-t border-[#243047]/70">
                          <td className="py-2.5 px-4 font-bold text-slate-400">{idx + 1}</td>
                          <td className="py-2.5 px-4 font-bold text-white">{row.player.emoji} {row.player.name}</td>
                          <td className="py-2.5 px-4 text-right font-extrabold text-emerald-400">{row.wins}</td>
                          <td className="py-2.5 px-4 text-right font-bold text-violet-300">{row.points}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {rounds.filter(r => r.status === 'REVEALED').map(r => {
                  const ballots = allRevealedBallots[r.id] || {};
                  const stats = computeRoundStats(r, ballots);
                  return (
                    <div key={r.id} className="rounded-2xl bg-[#111827] border border-[#243047] overflow-hidden">
                      <div className="p-4 border-b border-[#243047] flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="font-bold text-sm text-white">Round {r.number}: {r.title}</h3>
                          <p className="text-xs text-emerald-300">Winner: {stats.winningSongs.map(s => `${resolvePlayer(s.playerId).name} — ${s.title}`).join(' / ') || 'No votes yet'} ({stats.maxPts} pts)</p>
                        </div>
                        <button onClick={() => copyDiscordRecap(r)} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1.5">
                          <Share2 className="w-3.5 h-3.5" /> Copy Discord Recap
                        </button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-xs">
                          <thead>
                            <tr>
                              <th className="p-2 text-left bg-violet-950 text-violet-100">NAME</th>
                              {getOrderedSongs(r).map(s => <th key={s.id} className="p-2 text-center bg-violet-950/80 text-violet-100 border-l border-violet-800/40">{s.title}</th>)}
                            </tr>
                          </thead>
                          <tbody>
                            {Object.entries(ballots).map(([voterKey, b]) => {
                              const vp = resolvePlayer(voterKey);
                              return (
                                <tr key={voterKey} className="border-t border-[#243047]/60">
                                  <td
                                    title={b.manner ? `${vp.name} submitted ${b.manner}` : `${vp.name} submitted their vote`}
                                    className="p-2 font-bold text-slate-200 whitespace-nowrap cursor-help"
                                  >
                                    <span className="relative group inline-flex items-center gap-1">
                                      {vp.emoji} {vp.name}
                                      {b.manner && (
                                        <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-full ml-2 px-2.5 py-1 rounded-lg bg-[#0b0f19] border border-violet-500/50 text-[11px] font-medium text-violet-100 whitespace-nowrap shadow-xl z-20">
                                          {vp.name} submitted {b.manner}
                                        </span>
                                      )}
                                    </span>
                                  </td>
                                  {getOrderedSongs(r).map(s => {
                                    const raw = b.scores?.[s.id];
                                    const bonus = getMagicBoyBonus(r, voterKey, raw);
                                    const eff = getEffectiveScore(r, voterKey, raw);
                                    return <td key={s.id} className={`p-2 text-center border-l border-[#243047]/50 ${bonus > 0 ? 'text-fuchsia-300 font-bold' : ''}`}>{eff ?? '—'}{bonus > 0 ? '✨' : ''}</td>;
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="border-t-2 border-[#243047]">
                              <td className="p-2 font-extrabold bg-[#1a2335]">TOTAL</td>
                              {getOrderedSongs(r).map(s => (
                                <td key={s.id} className="p-2 text-center font-extrabold" style={getHeatStyle(stats.songTotals[s.id] || 0, stats.minPts, stats.maxPts)}>
                                  {stats.songTotals[s.id] || 0}
                                </td>
                              ))}
                            </tr>
                            <tr className="border-t border-[#243047]">
                              <td className="p-2 font-bold text-slate-400 bg-[#1a2335]">SUBMITTER</td>
                              {getOrderedSongs(r).map(s => <td key={s.id} className="p-2 text-center font-bold text-slate-300 bg-[#1a2335]/60">{resolvePlayer(s.playerId).short}</td>)}
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* TAB 4: GAMEMASTER (Only GM can access & create new seasons) */}
            {activeTab === 'gm' && isGM && (
              <div className="space-y-5">
                <div className="p-5 rounded-2xl bg-[#111827] border border-[#243047] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-bold text-lg text-white flex items-center gap-2"><Crown className="w-5 h-5 text-amber-400" /> Gamemaster Controls ({season.name})</h2>
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => setShowNewSeasonModal(true)} className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-amber-950 text-xs font-bold flex items-center gap-1.5">
                        <Plus className="w-4 h-4" /> New Season
                      </button>
                      <button onClick={handleAddRound} className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5">
                        <Plus className="w-4 h-4" /> Add Round
                      </button>
                    </div>
                  </div>

                  {/* Joined Players Roster + Reassign GM */}
                  <div className="space-y-2 pt-2 border-t border-[#243047]/70">
                    <p className="text-xs font-semibold text-slate-400">Joined Players ({(season.players || []).length}) — players set &amp; edit their own name + emoji when they sign in</p>
                    <div className="flex flex-wrap gap-2">
                      {(season.players || []).map(p => (
                        <div key={p.id} className="px-2.5 py-1.5 rounded-xl bg-[#0b0f19] border border-[#243047] flex items-center gap-2 text-xs">
                          <span>{p.emoji || '🎧'} <strong>{p.name}</strong></span>
                          {p.uid === season.gamemasterUid && <span className="text-[10px] font-bold text-amber-400">GM</span>}
                          {p.uid && p.uid !== season.gamemasterUid && (
                            <button
                              onClick={() => updateDoc(doc(db, 'seasons', season.id), { gamemasterUid: p.uid }).then(() => notify(`Assigned ${p.name} as GM.`, 'success'))}
                              className="text-[10px] text-violet-300 hover:underline"
                            >Make GM</button>
                          )}
                          {p.uid !== user.uid && (
                            <button onClick={() => handleRemovePlayer(p.id)} className="text-slate-500 hover:text-rose-400" title="Remove player">
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Rounds List with Plain-Text Prompts + Magic Boy */}
                <div className="space-y-3">
                  {rounds.map(r => {
                    const mb = r.magicBoy || DEFAULT_MAGIC_BOY;
                    return (
                      <div key={r.id} className="p-4 rounded-2xl bg-[#111827] border border-[#243047] space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                          <input
                            defaultValue={r.title}
                            onBlur={e => handleUpdateRoundField(r, { title: e.target.value })}
                            className="md:col-span-3 px-2.5 py-1.5 rounded-lg bg-[#0b0f19] border border-[#243047] text-xs font-semibold text-white"
                          />
                          <select
                            value={r.promptAuthorId || ''}
                            onChange={e => handleUpdateRoundField(r, { promptAuthorId: e.target.value })}
                            className="md:col-span-2 px-2 py-1.5 rounded-lg bg-[#0b0f19] border border-[#243047] text-xs text-slate-200"
                          >
                            {(season.players || []).map(p => <option key={p.id} value={p.id}>{p.emoji || '🎧'} {p.name}</option>)}
                          </select>
                          <input
                            defaultValue={r.prompt}
                            onBlur={e => handleUpdateRoundField(r, { prompt: e.target.value })}
                            className="md:col-span-4 px-2.5 py-1.5 rounded-lg bg-[#0b0f19] border border-[#243047] text-xs text-slate-300"
                          />
                          <div className="md:col-span-3 flex flex-wrap gap-1.5 justify-end">
                            {r.status === 'OPEN' && (
                              <>
                                <button onClick={() => handleStartRound(r, false)} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1">
                                  <Play className="w-3.5 h-3.5" /> Start + YT
                                </button>
                                <button onClick={() => handleStartRound(r, true)} className="px-2.5 py-1.5 rounded-lg bg-[#1a2335] border border-[#243047] text-slate-300 text-xs font-semibold">
                                  Start (No API)
                                </button>
                              </>
                            )}
                            {r.status === 'VOTING' && (
                              <button onClick={() => handleUpdateRoundField(r, { status: 'LOCKED', allVotedAt: new Date().toISOString() }).then(() => { setActiveRoundId(r.id); setActiveTab('vote'); notify('Voting locked — check for ties before revealing!', 'info'); })} className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-amber-950 text-xs font-bold flex items-center gap-1">
                                <Lock className="w-3.5 h-3.5" /> Lock &amp; Check Ties
                              </button>
                            )}
                            {(r.status === 'LOCKED' || r.status === 'TIEBREAKER') && (
                              <button onClick={() => { setActiveRoundId(r.id); setActiveTab('vote'); }} className="px-3 py-1.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-semibold flex items-center gap-1">
                                <Eye className="w-3.5 h-3.5" /> {r.status === 'LOCKED' ? 'Review & Reveal' : 'Manage Tiebreaker'}
                              </button>
                            )}
                            {r.status === 'REVEALED' && <span className="text-xs text-emerald-400 font-semibold self-center">Revealed</span>}
                            <button
                              onClick={() => setPendingDeleteRound(r)}
                              title={`Delete Round ${r.number}`}
                              className="p-1.5 rounded-lg bg-rose-600/15 hover:bg-rose-600/35 text-rose-300 border border-rose-500/30"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[#243047]/60 flex flex-wrap items-center gap-3 text-xs">
                          <span className="text-slate-400">🎵 {(r.songs || []).length} songs</span>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(mb.enabled)}
                              onChange={e => handleUpdateRoundField(r, { magicBoy: { ...mb, enabled: e.target.checked } })}
                            />
                            <span className="text-fuchsia-300 font-semibold flex items-center gap-1">
                              <Sparkles className="w-3.5 h-3.5" /> Magic Boy ({resolvePlayer(r.promptAuthorId).name})
                            </span>
                          </label>
                          {mb.enabled && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <label>1st +<input type="number" min="0" value={mb.bonusFirst} onChange={e => handleUpdateRoundField(r, { magicBoy: { ...mb, bonusFirst: Number(e.target.value) || 0 } })} className="w-12 ml-1 px-1 py-0.5 rounded bg-[#0b0f19] border border-[#243047] text-center" /></label>
                              <label>2nd +<input type="number" min="0" value={mb.bonusSecond} onChange={e => handleUpdateRoundField(r, { magicBoy: { ...mb, bonusSecond: Number(e.target.value) || 0 } })} className="w-12 ml-1 px-1 py-0.5 rounded bg-[#0b0f19] border border-[#243047] text-center" /></label>
                              <label>3rd +<input type="number" min="0" value={mb.bonusThird} onChange={e => handleUpdateRoundField(r, { magicBoy: { ...mb, bonusThird: Number(e.target.value) || 0 } })} className="w-12 ml-1 px-1 py-0.5 rounded bg-[#0b0f19] border border-[#243047] text-center" /></label>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Round-Linked Sudden Death Launcher */}
                <div className="p-5 rounded-2xl bg-[#111827] border border-[#243047] space-y-3">
                  <h3 className="font-bold text-sm text-white flex items-center gap-2"><Zap className="w-4 h-4 text-amber-400" /> Sudden Death Tiebreaker</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <select value={sdForm.roundId || activeRound?.id || ''} onChange={e => setSdForm(p => ({ ...p, roundId: e.target.value }))} className="px-2.5 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-xs">
                      {rounds.map(r => <option key={r.id} value={r.id}>Round {r.number}: {r.title}</option>)}
                    </select>
                    <select value={sdForm.p1 || season.players?.[0]?.id || ''} onChange={e => setSdForm(p => ({ ...p, p1: e.target.value }))} className="px-2.5 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-xs">
                      {(season.players || []).map(p => <option key={p.id} value={p.id}>{p.emoji || '🎧'} {p.name}</option>)}
                    </select>
                    <select value={sdForm.p2 || season.players?.[1]?.id || ''} onChange={e => setSdForm(p => ({ ...p, p2: e.target.value }))} className="px-2.5 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-xs">
                      {(season.players || []).map(p => <option key={p.id} value={p.id}>{p.emoji || '🎧'} {p.name}</option>)}
                    </select>
                    <button onClick={handleLaunchSuddenDeath} className="px-3 py-2 rounded-xl bg-amber-500 text-amber-950 font-bold text-xs">Launch Tiebreaker</button>
                  </div>
                  {rounds.filter(r => r.suddenDeath).map(r => (
                    <div key={r.id} className="p-2.5 rounded-xl bg-[#0b0f19] border border-[#243047] flex items-center justify-between text-xs">
                      <span>R{r.number}: {r.suddenDeath.tiedPlayerIds.map(id => resolvePlayer(id).name).join(' vs ')} ({r.suddenDeath.status})</span>
                      <div className="flex gap-1.5">
                        {r.suddenDeath.status === 'VOTING' && <button onClick={() => handleResolveSd(r)} className="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold">Resolve</button>}
                        <button onClick={() => handleUpdateRoundField(r, { suddenDeath: null })} className="px-2.5 py-1 rounded bg-rose-600/20 text-rose-300 font-semibold">Clear</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Player Profile Setup / Edit Modal (Self-Service Name + Emoji!) */}
      {showProfileModal && season && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveProfile} className="max-w-md w-full bg-[#111827] border border-[#243047] rounded-2xl p-6 space-y-4 shadow-2xl">
            <div>
              <h3 className="text-lg font-extrabold text-white">{myPlayer ? 'Edit Your Player Profile' : `Join ${season.name}`}</h3>
              <p className="text-xs text-slate-400 mt-0.5">Type your player name and pick an emoji avatar. You can edit this anytime.</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Player Name</label>
              <input
                required
                maxLength={24}
                value={profileName}
                onChange={e => setProfileName(e.target.value)}
                placeholder="e.g., Granite, Worm, Scott..."
                className="w-full px-3 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Pick an Emoji Avatar</label>
              <div className="grid grid-cols-8 gap-1.5">
                {EMOJI_CHOICES.map(em => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setProfileEmoji(em)}
                    className={`h-9 rounded-lg text-lg flex items-center justify-center border transition-all ${
                      profileEmoji === em ? 'bg-violet-600/30 border-violet-400 scale-105' : 'bg-[#0b0f19] border-[#243047] hover:border-slate-500'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              {myPlayer && (
                <button type="button" onClick={() => setShowProfileModal(false)} className="px-4 py-2 rounded-xl bg-[#1a2335] text-xs font-semibold text-slate-300">Cancel</button>
              )}
              <button type="submit" className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white">
                {myPlayer ? 'Save Profile' : 'Join Season'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Season Modal (GM Only) */}
      {showNewSeasonModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleCreateSeason} className="max-w-md w-full bg-[#111827] border border-[#243047] rounded-2xl p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-extrabold text-white">Create New Season</h3>
            <p className="text-xs text-slate-400">Players will enter their own name and pick an emoji avatar the first time they sign in.</p>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Season Name</label>
              <input required value={newSeasonName} onChange={e => setNewSeasonName(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-sm text-white" />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Number of Rounds</label>
              <input type="number" min="1" max="30" value={newSeasonRounds} onChange={e => setNewSeasonRounds(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-[#0b0f19] border border-[#243047] text-sm text-white" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewSeasonModal(false)} className="px-4 py-2 rounded-xl bg-[#1a2335] text-xs font-semibold text-slate-300">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white">Create Season</button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Round Confirmation Modal (GM Only) */}
      {pendingDeleteRound && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-[#111827] border border-rose-500/40 rounded-2xl p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-extrabold text-white">Delete Round {pendingDeleteRound.number}?</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              This will permanently remove <strong>"{pendingDeleteRound.title}"</strong> along with all of its submissions and ballots. Any points or round wins from this round will immediately disappear from the season scoreboard.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setPendingDeleteRound(null)} className="px-4 py-2 rounded-xl bg-[#1a2335] text-xs font-semibold text-slate-300">Cancel</button>
              <button onClick={() => handleDeleteRound(pendingDeleteRound)} className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white">Delete Round Permanently</button>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-4 right-4 z-50 px-4 py-2.5 rounded-xl bg-[#111827] border border-violet-500/40 text-xs font-semibold text-white shadow-xl">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
