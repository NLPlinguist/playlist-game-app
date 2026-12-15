import React, { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection, doc, getDoc, getDocs, onSnapshot, setDoc, updateDoc
} from 'firebase/firestore';
import { auth, db, signInPlayer, signInGamemasterWithYouTube, logout } from './firebase';
import { createRandomizedYouTubePlaylist, extractYouTubeId } from './youtube';
import { Crown, Disc3, LogOut, Music, Play, Share2, Vote, Youtube } from 'lucide-react';

const SEASON_ID = '2026-season-4';
const DEFAULT_MAGIC_BOY = { enabled: false, bonusFirst: 3, bonusSecond: 2, bonusThird: 1 };

export function getEffectiveScore(round, voterUid, rawScore) {
  if (typeof rawScore !== 'number') return rawScore;
  const mb = round?.magicBoy;
  if (!mb?.enabled || voterUid !== round?.promptAuthorUid) return rawScore;
  if (rawScore === 5) return rawScore + (Number(mb.bonusFirst) || 0);
  if (rawScore === 3) return rawScore + (Number(mb.bonusSecond) || 0);
  if (rawScore === 2) return rawScore + (Number(mb.bonusThird) || 0);
  return rawScore;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ytToken, setYtToken] = useState(null);
  const [season, setSeason] = useState(null);
  const [rounds, setRounds] = useState([]);
  const [activeTab, setActiveTab] = useState('vote');
  const [activeRoundId, setActiveRoundId] = useState('round_1');
  const [myBallot, setMyBallot] = useState({});
  const [submittedBallot, setSubmittedBallot] = useState(null);
  const [revealedBallots, setRevealedBallots] = useState({});
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => onAuthStateChanged(auth, (u) => setUser(u)), []);

  useEffect(() => {
    if (!user) return;
    const unsubSeason = onSnapshot(doc(db, 'seasons', SEASON_ID), (snap) => {
      if (snap.exists()) setSeason({ id: snap.id, ...snap.data() });
    });
    const unsubRounds = onSnapshot(collection(db, 'seasons', SEASON_ID, 'rounds'), (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.number - b.number);
      setRounds(list);
      if (list.length && !list.some(r => r.id === activeRoundId)) {
        const voting = list.find(r => r.status === 'VOTING') || list[0];
        setActiveRoundId(voting.id);
      }
    });
    return () => { unsubSeason(); unsubRounds(); };
  }, [user]);

  const activeRound = rounds.find(r => r.id === activeRoundId);

  useEffect(() => {
    if (!user || !activeRound) return;
    getDoc(doc(db, 'seasons', SEASON_ID, 'rounds', activeRound.id, 'ballots', user.uid)).then((snap) => {
      setSubmittedBallot(snap.exists() ? snap.data().scores : null);
    });
    if (activeRound.status === 'REVEALED') {
      getDocs(collection(db, 'seasons', SEASON_ID, 'rounds', activeRound.id, 'ballots')).then((snap) => {
        const all = {};
        snap.docs.forEach(d => { all[d.id] = d.data(); });
        setRevealedBallots(all);
      });
    } else {
      setRevealedBallots({});
    }
  }, [user, activeRound?.id, activeRound?.status]);

  async function handleStartRound(round) {
    try {
      let token = ytToken;
      if (!token) {
        const authRes = await signInGamemasterWithYouTube();
        token = authRes.youtubeAccessToken;
        setYtToken(token);
      }
      setStatusMsg('Creating randomized YouTube & YT Music playlist...');
      const pl = await createRandomizedYouTubePlaylist({
        accessToken: token,
        title: `${season?.name || 'Playlist Game'} — R${round.number}: ${round.title}`,
        description: `Prompt: ${round.prompt}`,
        songs: round.songs || []
      });
      await updateDoc(doc(db, 'seasons', SEASON_ID, 'rounds', round.id), {
        status: 'VOTING',
        playlistId: pl.playlistId,
        youtubeUrl: pl.youtubeUrl,
        ytMusicUrl: pl.ytMusicUrl,
        playlistOrder: pl.playlistOrder
      });
      setStatusMsg('Round started! Submissions locked and playlists published.');
    } catch (err) {
      setStatusMsg(`Error: ${err.message}`);
    }
  }

  async function handleRevealRound(round) {
    await updateDoc(doc(db, 'seasons', SEASON_ID, 'rounds', round.id), { status: 'REVEALED' });
    setStatusMsg(`Round ${round.number} results revealed!`);
  }

  async function handleUpdateMagicBoy(round, patch) {
    const next = { ...DEFAULT_MAGIC_BOY, ...(round.magicBoy || {}), ...patch };
    await updateDoc(doc(db, 'seasons', SEASON_ID, 'rounds', round.id), { magicBoy: next });
  }

  async function handleLaunchSuddenDeath(round, tiedPlayerUids) {
    await updateDoc(doc(db, 'seasons', SEASON_ID, 'rounds', round.id), {
      suddenDeath: {
        roundId: round.id,
        tiedPlayerUids,
        submissions: {},
        votes: {},
        status: 'SUBMITTING',
        winnerUid: null,
        arbiterUsed: false
      }
    });
    setStatusMsg(`Sudden Death tiebreaker attached to Round ${round.number}.`);
  }

  async function handleSubmitBallot() {
    if (!activeRound || !user) return;
    await setDoc(doc(db, 'seasons', SEASON_ID, 'rounds', activeRound.id, 'ballots', user.uid), {
      voterUid: user.uid,
      voterName: user.displayName || user.email,
      scores: myBallot,
      submittedAt: new Date().toISOString()
    });
    setSubmittedBallot(myBallot);
    setStatusMsg('Ballot locked in!');
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111827] border border-[#243047] rounded-2xl p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center mx-auto">
            <Disc3 className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-extrabold">Playlist Game</h1>
          <p className="text-sm text-slate-400">Sign in with Google to submit songs, vote on weekly playlists, and view season analytics.</p>
          <button onClick={signInPlayer} className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 font-semibold text-sm">
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  const isGM = !season?.gamemasterUid || season.gamemasterUid === user.uid;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-[#243047] bg-[#0b0f19]/90 backdrop-blur px-6 h-16 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Disc3 className="w-6 h-6 text-violet-400" />
          <span className="font-bold text-lg">{season?.name || 'Playlist Game'}</span>
        </div>
        <div className="flex items-center gap-2">
          {['vote', 'gm'].map(t => (
            <button key={t} onClick={() => setActiveTab(t)} className={`px-3 py-1.5 rounded-lg text-sm font-medium ${activeTab === t ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'}`}>
              {t === 'vote' ? 'Vote & Play' : 'Gamemaster'}
            </button>
          ))}
          <button onClick={logout} className="p-2 rounded-lg text-slate-400 hover:text-white" title="Sign out">
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto p-6 space-y-6">
        {statusMsg && <div className="p-3 rounded-xl bg-violet-950/60 border border-violet-500/40 text-xs text-violet-200">{statusMsg}</div>}

        {activeTab === 'vote' && activeRound && (
          <div className="space-y-4">
            <div className="p-5 rounded-2xl bg-[#111827] border border-[#243047] flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold">Round {activeRound.number}: {activeRound.title}</h2>
                <p className="text-sm text-slate-400">{activeRound.prompt}</p>
              </div>
              {activeRound.youtubeUrl && (
                <div className="flex gap-2">
                  <a href={activeRound.youtubeUrl} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-xl bg-red-600 text-xs font-semibold flex items-center gap-1.5"><Youtube className="w-4 h-4" /> YouTube</a>
                  <a href={activeRound.ytMusicUrl} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-xl bg-[#1a2335] border border-[#243047] text-xs font-semibold flex items-center gap-1.5"><Music className="w-4 h-4 text-rose-400" /> YT Music</a>
                </div>
              )}
            </div>

            {submittedBallot ? (
              <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-sm text-emerald-200">
                You have already submitted your ballot for this round.
              </div>
            ) : activeRound.status === 'VOTING' && (
              <button onClick={handleSubmitBallot} className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold">
                Submit Ballot
              </button>
            )}

            <div className="space-y-2.5">
              {(activeRound.songs || []).map((song) => {
                const isOwn = song.playerUid === user.uid;
                const score = (submittedBallot || myBallot)[song.id];
                const vid = song.videoId || extractYouTubeId(song.url);
                return (
                  <div key={song.id} className="p-3.5 rounded-xl bg-[#111827] border border-[#243047] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {vid && <img src={`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`} alt={song.title} className="w-16 h-10 object-cover rounded-lg" />}
                      <a href={song.url} target="_blank" rel="noreferrer" className="font-semibold text-sm hover:text-violet-300 truncate">{song.title}</a>
                    </div>
                    <div className="flex gap-1.5">
                      {isOwn ? <span className="px-3 py-1 rounded-lg bg-violet-500/20 text-violet-300 text-xs font-bold">X (Own)</span> : [5,3,2,1,0].map(pts => (
                        <button
                          key={pts}
                          disabled={Boolean(submittedBallot) || activeRound.status !== 'VOTING'}
                          onClick={() => setMyBallot(prev => ({ ...prev, [song.id]: pts }))}
                          className={`w-8 h-8 rounded-lg text-xs font-bold border ${score === pts ? 'bg-violet-600 border-violet-400 text-white' : 'bg-[#1a2335] border-[#243047] text-slate-300'}`}
                        >{pts}</button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'gm' && isGM && (
          <div className="space-y-3">
            <h2 className="text-xl font-bold flex items-center gap-2"><Crown className="w-5 h-5 text-amber-400" /> Gamemaster Controls</h2>
            {rounds.map(r => (
              <div key={r.id} className="p-4 rounded-xl bg-[#111827] border border-[#243047] flex items-center justify-between gap-3">
                <div className="space-y-1.5">
                  <p className="font-semibold text-sm">R{r.number}: {r.title} ({r.status})</p>
                  <p className="text-xs text-slate-400">{r.prompt}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(r.magicBoy?.enabled)}
                        onChange={(e) => handleUpdateMagicBoy(r, { enabled: e.target.checked })}
                      />
                      <span className="text-fuchsia-300 font-semibold">Magic Boy</span>
                    </label>
                    {r.magicBoy?.enabled && (
                      <>
                        <label className="flex items-center gap-1">1st +<input type="number" min="0" value={r.magicBoy.bonusFirst ?? 3} onChange={(e) => handleUpdateMagicBoy(r, { bonusFirst: Number(e.target.value) || 0 })} className="w-12 px-1 py-0.5 rounded bg-[#0b0f19] border border-[#243047] text-center" /></label>
                        <label className="flex items-center gap-1">2nd +<input type="number" min="0" value={r.magicBoy.bonusSecond ?? 2} onChange={(e) => handleUpdateMagicBoy(r, { bonusSecond: Number(e.target.value) || 0 })} className="w-12 px-1 py-0.5 rounded bg-[#0b0f19] border border-[#243047] text-center" /></label>
                        <label className="flex items-center gap-1">3rd +<input type="number" min="0" value={r.magicBoy.bonusThird ?? 1} onChange={(e) => handleUpdateMagicBoy(r, { bonusThird: Number(e.target.value) || 0 })} className="w-12 px-1 py-0.5 rounded bg-[#0b0f19] border border-[#243047] text-center" /></label>
                      </>
                    )}
                  </div>
                </div>
                {r.status === 'OPEN' && (
                  <button onClick={() => handleStartRound(r)} className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold flex items-center gap-1.5">
                    <Play className="w-3.5 h-3.5" /> Start Round &amp; Create Playlists
                  </button>
                )}
                {r.status === 'VOTING' && (
                  <button onClick={() => handleRevealRound(r)} className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold">
                    Reveal Results
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
