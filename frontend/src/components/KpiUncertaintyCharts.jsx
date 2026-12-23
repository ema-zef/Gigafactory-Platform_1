import { useState } from "react";
import { KPI_SERIES, formatKpi as fmt, kpiChartData } from "./uncertaintyCharts";

const LEFT=43, RIGHT=412, WIDTH=RIGHT-LEFT;
const xFor = (v, data) => LEFT + WIDTH*(v-data.low)/(data.high-data.low);
const description = (metric,unit,s) => `${metric}, ${unit}. Minimum ${fmt(s.min)}, P5 ${fmt(s.p5)}, median ${fmt(s.p50)}, P95 ${fmt(s.p95)}, maximum ${fmt(s.max)}, deterministic ${fmt(s.deterministic)}.`;

function BoxPlot({series,data,unit}) {
  const s=data.summary, x=v=>xFor(v,data);
  return <svg viewBox="0 0 440 90" className="kpi-svg" role="img" aria-label={`${series.label} box plot: ${description(series.label,unit,s)}`}>
    <line x1={LEFT} x2={RIGHT} y1="64" y2="64" className="kpi-axis-line" />
    <line x1={x(s.p5)} x2={x(s.p95)} y1="30" y2="30" stroke={series.color} strokeWidth="2" />
    {[s.p5,s.p95].map((v,i)=><line key={i} x1={x(v)} x2={x(v)} y1="20" y2="40" stroke={series.color} strokeWidth="2" />)}
    <rect x={x(s.p25)} y="16" width={Math.max(1,x(s.p75)-x(s.p25))} height="28" rx="3" fill={series.color} fillOpacity=".18" stroke={series.color} strokeWidth="1.5"><title>{`P25–P75: ${fmt(s.p25)}–${fmt(s.p75)} ${unit}`}</title></rect>
    <line x1={x(s.p50)} x2={x(s.p50)} y1="15" y2="45" stroke={series.color} strokeWidth="3"><title>{`Median: ${fmt(s.p50)} ${unit}`}</title></line>
    {[s.min,s.max].map((v,i)=><circle key={i} cx={x(v)} cy="30" r="3" fill={series.color}><title>{`${i===0?"Observed minimum":"Observed maximum"}: ${fmt(v)} ${unit}`}</title></circle>)}
    <line x1={x(s.deterministic)} x2={x(s.deterministic)} y1="6" y2="56" className="kpi-baseline"><title>{`Deterministic: ${fmt(s.deterministic)} ${unit}`}</title></line>
    <text x={LEFT} y="81" textAnchor="start">{fmt(data.low)}</text><text x={RIGHT} y="81" textAnchor="end">{fmt(data.high)}</text>
  </svg>;
}

function DistributionPlot({series,data,unit}) {
  const s=data.summary, x=v=>xFor(v,data), top=16, bottom=118, height=bottom-top;
  const single=data.histogram.length===1 && data.histogram[0].min===data.histogram[0].max;
  return <svg viewBox="0 0 440 150" className="kpi-svg" role="img" aria-label={`${series.label} empirical distribution, percentage of iterations: ${description(series.label,unit,s)}`}>
    {[0,.5,1].map(f=><g key={f}><line x1={LEFT} x2={RIGHT} y1={bottom-f*height} y2={bottom-f*height} className="kpi-grid-line"/><text x={LEFT-4} y={bottom-f*height+4} textAnchor="end" className="kpi-tick">{Number((f*data.maxShare).toFixed(1))}%</text></g>)}
    {data.histogram.map((b,i)=>{
      const start=x(b.min), end=x(b.max), barWidth=single?12:Math.max(1,end-start-1), barHeight=height*b.share/data.maxShare;
      return <rect key={i} x={single?start-6:start+.5} y={bottom-barHeight} width={barWidth} height={barHeight} fill={series.color} fillOpacity=".68" rx="1"><title>{`${fmt(b.min)}–${fmt(b.max)} ${unit}: ${b.count.toLocaleString()} iterations (${fmt(b.share)}%)`}</title></rect>;
    })}
    {[s.p5,s.p95].filter(Number.isFinite).map((v,i)=><line key={i} x1={x(v)} x2={x(v)} y1={top} y2={bottom} stroke={series.color} strokeDasharray="3 3" strokeWidth="1.5" />)}
    <line x1={x(s.p50)} x2={x(s.p50)} y1={top} y2={bottom} stroke={series.color} strokeWidth="2.5"><title>{`Median: ${fmt(s.p50)} ${unit}`}</title></line>
    <line x1={x(s.deterministic)} x2={x(s.deterministic)} y1={top} y2={bottom} className="kpi-baseline"><title>{`Deterministic: ${fmt(s.deterministic)} ${unit}`}</title></line>
    <line x1={LEFT} x2={RIGHT} y1={bottom} y2={bottom} className="kpi-axis-line" />
    <text x={LEFT} y="137" textAnchor="start">{fmt(data.low)}</text><text x={RIGHT} y="137" textAnchor="end">{fmt(data.high)}</text>
  </svg>;
}

export default function KpiUncertaintyCharts({result}) {
  const [basis,setBasis]=useState("perCell"), [view,setView]=useState("both");
  const cards=KPI_SERIES.map(series=>({series,data:kpiChartData(result,series[basis])})).filter(c=>c.data);
  const costIntensity=kpiChartData(result,"cost_per_kwh");
  if(costIntensity)cards.push({series:{label:"Cost per kWh",unit:"€/kWh",color:"#315a9a",fixedUnit:true},data:costIntensity});
  if (!cards.length) return null;
  const suffix=basis==="daily"?"/day":result.production_mode==="cell_equivalent_electrodes"?"/cell-eq":"/cell";
  return <div className="kpi-uncertainty-charts">
    <div className="kpi-chart-header"><h4>KPI uncertainty ranges</h4><div className="kpi-chart-controls">
      <label>Basis <select value={basis} onChange={e=>setBasis(e.target.value)}><option value="perCell">Per cell</option><option value="daily">Per day</option></select></label>
      <label>Chart <select value={view} onChange={e=>setView(e.target.value)}><option value="both">Box + distribution</option><option value="box">Box plots</option><option value="distribution">Distributions</option></select></label>
    </div></div>
    <p className="kpi-legend"><span className="kpi-legend-box"/> P25–P75 box · P5–P95 whiskers · dots: observed min/max · <span className="kpi-legend-dash"/> deterministic baseline. Histograms show the actual sample frequency, not an assumed normal distribution.</p>
    <div className="kpi-chart-grid">{cards.map(({series,data})=>{
      const s=data.summary, unit=series.fixedUnit?series.unit:series.unit+suffix;
      return <article className="kpi-chart-card" key={series.label} style={{"--kpi-color":series.color}}>
        <header><h5>{series.label} <span>({unit})</span></h5><div className="kpi-range"><strong>{fmt(s.p50)}</strong><span>Median · P5–P95: {fmt(s.p5)}–{fmt(s.p95)}</span></div></header>
        {(view==="both"||view==="box") && (data.boxAvailable?<><div className="kpi-chart-caption">Box plot · {unit}</div><BoxPlot series={series} data={data} unit={unit}/></>:<p className="kpi-missing">Rerun the uncertainty simulation to calculate quartiles.</p>)}
        {(view==="both"||view==="distribution") && (data.histogram.length?<><div className="kpi-chart-caption">Empirical distribution · share of iterations</div><DistributionPlot series={series} data={data} unit={unit}/></>:<p className="kpi-missing">Rerun the uncertainty simulation to calculate the distribution.</p>)}
        {s.min===s.max&&<p className="kpi-missing">All simulated outcomes are equal.</p>}
      </article>;
    })}</div>
  </div>;
}
