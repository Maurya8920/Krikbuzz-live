import { scoreText, type InningsCard } from '../cricket';

const head = 'py-2 pl-3 text-right font-normal';
const cell = 'py-2 pl-3 text-right tabular-nums';

export default function InningsTable({ innings, team }: { innings: InningsCard; team: string }) {
  return (
    <section className="card p-5 sm:px-7" aria-label={`${team} scorecard`}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-medium">{team}</h2>
        <p className="tabular-nums">
          {scoreText(innings)} <span className="text-sm text-neutral-300">({innings.overs} ov)</span>
        </p>
      </div>
      <table className="mt-3 w-full text-sm">
        <thead className="text-neutral-300">
          <tr>
            <th scope="col" className="py-2 text-left font-normal">
              Batter
            </th>
            <th scope="col" className={head}>
              <abbr title="Runs">R</abbr>
            </th>
            <th scope="col" className={head}>
              <abbr title="Balls faced">B</abbr>
            </th>
            <th scope="col" className={head}>
              4s
            </th>
            <th scope="col" className={head}>
              6s
            </th>
          </tr>
        </thead>
        <tbody>
          {innings.batting.map((b) => (
            <tr key={b.name} className="border-t border-white/10">
              <th scope="row" className="py-2 text-left font-normal">
                {b.name}
                <span className="block text-neutral-300">{b.dismissal ?? 'not out'}</span>
              </th>
              <td className={`${cell} font-semibold`}>{b.runs}</td>
              <td className={cell}>{b.balls}</td>
              <td className={cell}>{b.fours}</td>
              <td className={cell}>{b.sixes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-white/10 py-2 text-sm text-neutral-300">Extras {innings.extras}</p>
      <table className="mt-3 w-full text-sm">
        <thead className="text-neutral-300">
          <tr>
            <th scope="col" className="py-2 text-left font-normal">
              Bowler
            </th>
            <th scope="col" className={head}>
              <abbr title="Overs">O</abbr>
            </th>
            <th scope="col" className={head}>
              <abbr title="Runs given">R</abbr>
            </th>
            <th scope="col" className={head}>
              <abbr title="Wickets">W</abbr>
            </th>
          </tr>
        </thead>
        <tbody>
          {innings.bowling.map((b) => (
            <tr key={b.name} className="border-t border-white/10">
              <th scope="row" className="py-2 text-left font-normal">
                {b.name}
              </th>
              <td className={cell}>{b.overs}</td>
              <td className={cell}>{b.runs}</td>
              <td className={`${cell} font-semibold`}>{b.wickets}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
