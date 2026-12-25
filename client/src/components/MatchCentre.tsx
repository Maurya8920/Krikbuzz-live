import { useCallback, useState } from 'react';
import type { Match, Session } from '../api';
import {
  ballResult,
  battingTeam,
  OVERS_PER_INNINGS,
  runRate,
  scoreText,
  type Ball,
  type Scorecard,
} from '../cricket';
import { useMatches } from '../useMatches';
import { useFans } from '../useFans';
import { useMatchFeed, type LiveMessage } from '../useMatchFeed';
import AskPanel, { type Exchange } from './AskPanel';
import BallChip from './BallChip';
import BallFeed from './BallFeed';
import ChatPanel from './ChatPanel';
import InningsTable from './InningsTable';
import Leaderboard from './Leaderboard';
import { ErrorBox, LoadingBox } from './LoadState';
import PredictPanel from './PredictPanel';
import Tabs from './Tabs';

export interface FanProps {
  session: Session | null;
  onLogin: () => void;
  /** The server no longer accepts the saved login. */
  onSessionExpired: () => void;
}

export default function MatchCentre({ matchId, ...fan }: FanProps & { matchId: string }) {
  const { matches, error, reload } = useMatches();
  const match = matches?.find((m) => m.id === matchId);

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!matches) return <LoadingBox label="Loading match" />;
  if (!match) {
    return (
      <div className="card">
        <h1 className="text-xl font-medium">Match not found</h1>
        <a href="#/" className="mt-3 inline-block underline underline-offset-4">
          See all matches
        </a>
      </div>
    );
  }
  return <LiveMatch match={match} {...fan} />;
}

function LiveMatch({ match, ...fan }: FanProps & { match: Match }) {
  const [tab, setTab] = useState('balls');
  // Kept here so the answers stay when the fan opens another tab.
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const fans = useFans(match.id, fan);
  const { receive } = fans;
  const onMessage = useCallback((message: LiveMessage) => receive(message), [receive]);
  const { balls, card, status } = useMatchFeed(match.id, match.runSince, onMessage);
  const last = balls.at(-1);
  const lastWicket = balls.findLast((b) => b.isWicket);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
      <div className="space-y-4">
        <section className="card p-5 sm:p-7" aria-labelledby="match-title">
          <div className="flex items-start justify-between gap-4">
            <h1 id="match-title" className="font-medium">
              {match.teamA} vs {match.teamB}
            </h1>
            <p role="status" className="text-sm font-medium">
              {status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
            </p>
          </div>
          {last ? (
            <Scoreboard match={match} card={card} balls={balls} last={last} />
          ) : (
            <p className="mt-6 text-neutral-300">Waiting for the first ball…</p>
          )}
        </section>
        {last && (
          <PredictPanel
            balls={balls}
            card={card}
            predictions={fans.predictions}
            loggedIn={!!fan.session}
            onPredict={fans.predict}
            onLogin={fan.onLogin}
          />
        )}
        {last && <Crease card={card} last={last} />}
      </div>
      <Tabs
        className="card p-0 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        label="Match details"
        selected={tab}
        onSelect={setTab}
        tabs={[
          {
            id: 'balls',
            label: 'Balls',
            content: last ? (
              <BallFeed balls={balls} />
            ) : (
              <p className="p-5 text-neutral-300">No balls yet.</p>
            ),
          },
          {
            id: 'chat',
            label: 'Chat',
            content: (
              <ChatPanel
                messages={fans.messages}
                error={fans.chatError}
                onRetry={fans.reload}
                userId={fan.session?.user.id ?? null}
                onSend={fans.sendMessage}
                onLogin={fan.onLogin}
              />
            ),
          },
          {
            id: 'ask',
            label: 'Ask',
            content: <AskPanel matchId={match.id} exchanges={exchanges} onChange={setExchanges} />,
          },
          {
            id: 'leaders',
            label: 'Leaders',
            content: (
              <Leaderboard
                rows={fans.leaderboard}
                error={fans.leaderboardError}
                onRetry={fans.reload}
                userId={fan.session?.user.id ?? null}
              />
            ),
          },
        ]}
      />
      {last && (
        <div className="space-y-4">
          {[...card.innings].reverse().map((innings) => (
            <InningsTable
              key={innings.innings}
              innings={innings}
              team={battingTeam(match, last.runId, innings.innings)}
            />
          ))}
        </div>
      )}
      {/* Read out by screen readers. Only wickets, because a ball comes every few seconds. */}
      <p role="status" className="sr-only">
        {lastWicket ? `Wicket! ${ballResult(lastWicket)}` : ''}
      </p>
    </div>
  );
}

interface ScoreboardProps {
  match: Match;
  card: Scorecard;
  balls: Ball[];
  last: Ball;
}

function Scoreboard({ match, card, balls, last }: ScoreboardProps) {
  const now = card.innings.at(-1)!;
  const first = card.innings.length === 2 ? card.innings[0]! : null;
  const thisOver = balls.filter((b) => b.innings === last.innings && b.over === last.over);

  return (
    <>
      <div className="mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <p className="text-lg">{battingTeam(match, last.runId, now.innings)}</p>
          <p className="text-6xl leading-none font-medium tracking-[-0.04em] tabular-nums sm:text-8xl">
            {scoreText(now)}
          </p>
        </div>
        <dl className="flex gap-6 tabular-nums">
          <Figure label="Overs" value={now.overs} />
          <Figure label="Run rate" value={now.runRate.toFixed(2)} />
        </dl>
      </div>
      <p className="mt-5 text-neutral-100">
        <Situation match={match} card={card} runId={last.runId} />
      </p>
      {first && (
        <p className="mt-1 text-sm text-neutral-300">
          {battingTeam(match, last.runId, 1)} made {scoreText(first)} in {first.overs} overs
        </p>
      )}
      <div className="mt-5 flex items-center gap-3 border-t border-white/10 pt-5">
        <h2 className="shrink-0 text-sm text-neutral-300">This over</h2>
        <div className="flex flex-wrap gap-1.5">
          {thisOver.map((ball) => (
            <BallChip key={ball.seq} ball={ball} />
          ))}
        </div>
      </div>
      {last.commentary && <p className="mt-4 min-h-12 text-neutral-100">{last.commentary}</p>}
    </>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-neutral-300">{label}</dt>
      <dd className="text-2xl font-medium">{value}</dd>
    </div>
  );
}

/** One line that tells a fan where the match stands. */
function Situation({ match, card, runId }: { match: Match; card: Scorecard; runId: number }) {
  if (card.result) {
    const { winnerInnings, text } = card.result;
    return winnerInnings ? `${battingTeam(match, runId, winnerInnings)} ${text}` : text;
  }
  const chase = card.innings.find((i) => i.innings === 2);
  if (card.target === null) return `First innings, ${OVERS_PER_INNINGS} overs a side`;
  const team = battingTeam(match, runId, 2);
  if (!chase) return `${team} need ${card.target} to win`;
  const needed = card.target - chase.runs;
  const ballsLeft = OVERS_PER_INNINGS * 6 - chase.legalBalls;
  const rate = runRate(needed, ballsLeft).toFixed(2);
  return `${team} need ${needed} from ${ballsLeft} balls, ${rate} an over`;
}

function Crease({ card, last }: { card: Scorecard; last: Ball }) {
  const innings = card.innings.at(-1)!;
  const batters = innings.batting.filter(
    (b) => b.dismissal === null && (b.name === last.batter || b.name === last.nonStriker),
  );
  const bowler = innings.bowling.find((b) => b.name === last.bowler)!;
  return (
    <section className="card p-5 sm:px-7" aria-label="Players in the middle">
      <dl className="grid gap-x-8 gap-y-3 tabular-nums sm:grid-cols-2">
        {batters.map((b) => (
          <PlayerLine key={b.name} name={b.name} value={`${b.runs} (${b.balls})`} />
        ))}
        <PlayerLine name={bowler.name} value={`${bowler.wickets}/${bowler.runs} (${bowler.overs})`} />
      </dl>
    </section>
  );
}

function PlayerLine({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-neutral-300">{name}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
