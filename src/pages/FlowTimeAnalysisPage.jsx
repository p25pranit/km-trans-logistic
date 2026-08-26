import React, { useEffect, useMemo, useState } from 'react';
import { Timer, Hash } from 'lucide-react';
import Card from '../components/ui/Card.jsx';
import ChartBox from '../components/charts/ChartBox.jsx';
import StatTile from '../components/ui/StatTile.jsx';
import { BASE_LINE_OPTIONS, styledDataset, chartTrend } from '../lib/chartTheme.js';
import { countLE, liveFlowStatsFiltered, deriveArrivalCategory, computeFilteredFlowTimeSeries } from '../engine/frameSelectors.js';
import { JOB_TYPES } from '../engine/desEngine.js';
import { CATEGORY_LABEL } from '../lib/styleMaps.js';
import { CHART_LINE_COLORS, fmtDuration } from '../lib/theme.js';

const CATEGORY_ORDER = ['standard', 'medium', 'long', 'inspection'];

// "Arrival Category" dropdown options — sentinel values (prefixed `cat:` so
// they can never collide with a real JOB_TYPES id) selecting an aggregate
// view across the Accident/Standard classification instead of one specific
// job type. `predicate` filters `result.trucks`; `seriesKey` looks up the
// matching precomputed running-average series in `result.flowByCategory`
// (see computeCategoryFlowTimeSeries in frameSelectors.js).
const CATEGORY_VIEWS = {
  'cat:all': { label: 'All Jobs', seriesKey: 'all', predicate: () => true, color: CHART_LINE_COLORS.flowTime },
  'cat:accident': { label: 'Accident Repair', seriesKey: 'accident', predicate: (tr) => deriveArrivalCategory(tr.job) === 'accident', color: CHART_LINE_COLORS.accident },
  'cat:standard': { label: 'Standard', seriesKey: 'standard', predicate: (tr) => deriveArrivalCategory(tr.job) === 'standard', color: CHART_LINE_COLORS.standard },
};

// "Vehicle Type" dropdown — a second, independent filter next to the
// existing Job Type / Arrival Category one above, so the two combine (e.g.
// "Air Filter Change" + "Flatbed Carrier", or "All Jobs" + "Car Carrier").
// `tr.vehicleType` is set once per truck at arrival time (see desEngine.js's
// simulate()) to exactly one of these two literal strings — never changed
// or re-derived here, just read. "All Vehicles" (the default) applies no
// extra filter, so leaving this dropdown untouched reproduces the page's
// original behavior exactly.
const VEHICLE_VIEWS = {
  'veh:all': { label: 'All Vehicles', predicate: () => true },
  'veh:flatbed': { label: 'Flatbed Carrier', predicate: (tr) => tr.vehicleType === 'Flatbed Carrier' },
  'veh:car': { label: 'Car Carrier', predicate: (tr) => tr.vehicleType === 'Car Carrier' },
};

/** "Flow time" is time-in-system — arrival to departure — for a completed
 *  job, exactly the same quantity the engine's own avgSystem KPI and the
 *  Excel exports' "Time in System" column already report. This page mirrors
 *  the Bay/Worker Utilization pages' shape (a Card, a dropdown selecting
 *  which slice of the run to look at, a stat-tile row, one ChartBox)
 *  applied to a different underlying question: not "how busy is this
 *  resource", but "how long does this particular slice of jobs take a
 *  truck to get through, start to finish".
 *
 *  The dropdown offers two kinds of slice: the original per-job-type view
 *  (unchanged — one specific job like "Air Filter Change"), and a newer
 *  "Arrival Category" view (All Jobs / Accident Repair / Standard) that
 *  aggregates across the Accident-vs-Standard classification instead. Both
 *  read from the exact same underlying truck records; only which trucks
 *  get included differs. */
export default function FlowTimeAnalysisPage({ result, frame }) {
  const [selected, setSelected] = useState('cat:all');
  // Second, independent dropdown — see VEHICLE_VIEWS above for why it
  // combines with `selected` instead of replacing it.
  const [vehicleFilter, setVehicleFilter] = useState('veh:all');

  useEffect(() => {
    if (!result) return;
    const valid = CATEGORY_VIEWS[selected] || JOB_TYPES.some((j) => j.id === selected);
    if (!valid) setSelected('cat:all');
  }, [result, selected]);

  const categoryView = CATEGORY_VIEWS[selected] || null;
  const job = categoryView ? null : (JOB_TYPES.find((j) => j.id === selected) || JOB_TYPES[0]);
  const vehicleView = VEHICLE_VIEWS[vehicleFilter] || VEHICLE_VIEWS['veh:all'];

  // The Job Type / Arrival Category predicate, exactly as before, combined
  // with the Vehicle Type predicate only when it isn't "All Vehicles" — so
  // with the default Vehicle Type selection this is byte-for-byte the same
  // predicate the page always used, and every existing view (per job type,
  // per arrival category) keeps computing exactly as it did before this
  // dropdown existed.
  const basePredicate = categoryView ? categoryView.predicate : (tr) => tr.job.id === job.id;
  const combinedPredicate = vehicleFilter === 'veh:all'
    ? basePredicate
    : (tr) => basePredicate(tr) && vehicleView.predicate(tr);

  // Only computed when a Vehicle Type filter is actually active (see
  // computeFilteredFlowTimeSeries's own comment) — numPoints=150 matches
  // the numPoints useSimulation.js already uses for
  // computeFlowTimeSeries/computeCategoryFlowTimeSeries, so this series'
  // sampleTimes grid lines up exactly with result.flow.sampleTimes below.
  // Must run before the early return (Rules of Hooks); depends on
  // [result, selected, vehicleFilter] since combinedPredicate is fully
  // determined by those three.
  const filteredSeriesInfo = useMemo(() => {
    if (!result || vehicleFilter === 'veh:all') return null;
    return computeFilteredFlowTimeSeries(result, 150, combinedPredicate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, selected, vehicleFilter]);

  if (!result || !frame) {
    return (
      <Card title="Flow Time Analysis" icon={Timer}>
        <p className="text-[12.5px] text-ink-faint">Run the simulation to explore flow time for an individual job type, arrival category, or vehicle type.</p>
      </Card>
    );
  }

  const displayName = categoryView ? categoryView.label : job.name;
  const displayNameFull = vehicleFilter === 'veh:all' ? displayName : `${displayName} — ${vehicleView.label}`;

  // Exact, live-recomputed stats as of the current playback instant — see
  // liveFlowStatsFiltered's own comments for why these aren't read from a
  // coarse precomputed sample grid the way the chart series below is.
  const stats = liveFlowStatsFiltered(result, frame.t, combinedPredicate);

  // The chart, on the other hand, uses a precomputed running-average
  // series wherever possible: the existing per-run computeFlowTimeSeries /
  // computeCategoryFlowTimeSeries results when Vehicle Type is "All
  // Vehicles" (unchanged from before), or the new
  // computeFilteredFlowTimeSeries result (computed just above) whenever a
  // specific vehicle type is selected.
  const sampleTimes = result.flow.sampleTimes;
  const idx = Math.max(0, Math.min(sampleTimes.length - 1, countLE(sampleTimes, frame.t)));
  const labels = sampleTimes.map((t) => (t / (result.dayMinutes || 1440)).toFixed(1));
  const seriesInfo = vehicleFilter === 'veh:all'
    ? (categoryView ? result.flowByCategory.byCategory[categoryView.seriesKey] : result.flow.byJob[job.id])
    : filteredSeriesInfo;
  const series = seriesInfo ? seriesInfo.series : sampleTimes.map(() => null);
  const lineColor = categoryView ? categoryView.color : CHART_LINE_COLORS.flowTime;

  const chartData = {
    labels,
    datasets: [
      styledDataset({
        series,
        idx,
        color: lineColor,
        label: `${displayNameFull} — running average flow time (min)`,
      }),
    ],
  };

  return (
    <div className="flex flex-col gap-4">
      <Card
        title="Flow Time Analysis"
        icon={Timer}
        right={
          <div className="flex items-center gap-2">
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="rounded-md border border-line bg-white px-2.5 py-1.5 text-[12.5px] text-ink focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            >
              <optgroup label="Arrival Category">
                {Object.entries(CATEGORY_VIEWS).map(([value, v]) => (
                  <option key={value} value={value}>{v.label}</option>
                ))}
              </optgroup>
              <optgroup label="By Job Type">
                {CATEGORY_ORDER.map((cat) => {
                  const jobsInCat = JOB_TYPES.filter((j) => j.category === cat);
                  if (!jobsInCat.length) return null;
                  return jobsInCat.map((j) => (
                    <option key={j.id} value={j.id}>{`${CATEGORY_LABEL[cat]} — ${j.name}`}</option>
                  ));
                })}
              </optgroup>
            </select>
            <select
              value={vehicleFilter}
              onChange={(e) => setVehicleFilter(e.target.value)}
              title="Restrict the selection above to one truck type"
              className="rounded-md border border-line bg-white px-2.5 py-1.5 text-[12.5px] text-ink focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            >
              {Object.entries(VEHICLE_VIEWS).map(([value, v]) => (
                <option key={value} value={value}>{v.label}</option>
              ))}
            </select>
          </div>
        }
      >
        <div className="mb-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <StatTile value={fmtDuration(stats.avg, result.dayMinutes)} label="Average Flow Time" />
          <StatTile value={fmtDuration(stats.median, result.dayMinutes)} label="Median Flow Time" />
          <StatTile value={fmtDuration(stats.min, result.dayMinutes)} label="Minimum" valueClassName="text-[19px] font-extrabold tabular-nums text-emerald-600" />
          <StatTile value={fmtDuration(stats.max, result.dayMinutes)} label="Maximum" valueClassName="text-[19px] font-extrabold tabular-nums text-red-500" />
          <StatTile value={fmtDuration(stats.stdDev, result.dayMinutes)} label="Std. Deviation" valueClassName="text-[19px] font-extrabold tabular-nums text-violet-600" />
          <StatTile
            valueNode={<div className="flex items-center justify-center gap-1 text-[19px] font-extrabold tabular-nums text-ink"><Hash size={14} className="text-ink-faint" />{stats.n}</div>}
            label="Completed So Far"
          />
        </div>

        <p className="mb-3 text-[11px] text-ink-faint">
          Flow time = time in system (arrival to departure) for completed <span className="font-semibold text-ink-soft">{displayNameFull}</span> {categoryView ? '' : 'jobs '}only —
          statistics above cover every one of those jobs that has fully departed as of the current simulated time; a job still queued or in service
          doesn't have a known flow time yet, so it isn't counted until it does.
          {categoryView && categoryView !== CATEGORY_VIEWS['cat:all'] && ' "Accident Repair" and "Standard" here match the same arrival-category classification used by the Live KPI cards and Simulation Summary.'}
          {vehicleFilter !== 'veh:all' && ` Restricted further to ${vehicleView.label} trucks only — switch the second dropdown back to "All Vehicles" to combine both vehicle types again.`}
        </p>

        <ChartBox
          title={`${displayNameFull} — Running Average Flow Time Over Time`}
          subtitle="Cumulative average of every completed job of this type so far, revealed live"
          trend={chartTrend(series, idx)}
          height={320}
          data={chartData}
          options={{
            ...BASE_LINE_OPTIONS,
            plugins: {
              ...BASE_LINE_OPTIONS.plugins,
              tooltip: {
                ...BASE_LINE_OPTIONS.plugins.tooltip,
                callbacks: { label: (ctx) => `${fmtDuration(ctx.parsed.y, result.dayMinutes)} avg flow time` },
              },
            },
          }}
        />
      </Card>
    </div>
  );
}
