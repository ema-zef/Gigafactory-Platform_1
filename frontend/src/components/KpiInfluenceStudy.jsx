import { useMemo, useRef, useState } from "react";
import RouteSectionDisclosure from "./RouteSectionDisclosure.jsx";
import { FigureDownload, ResultsDownload } from "./ScientificResultDownloads.jsx";
import { influenceRegions } from "./parameterChangeInfluence.js";
import { KPI_OBJECTIVES, DEFAULT_KPI_WEIGHTS, captureKpiCase, scoreKpiCase, validateKpiWeights, kpiStudySheets } from "./kpiInfluenceStudy.js";

const fmt=(n,d=4)=>Number.isFinite(n)?Number(n.toFixed(d)).toLocaleString(undefined,{maximumFractionDigits:d}):"—";
const pct=n=>Number.isFinite(n)?fmt(n*100,2)+"%":"—";
const region=p=>p.draws?influenceRegions[p.region].label:"Deterministic "+influenceRegions[p.region].label.toLowerCase();
const MAX_CASES=30;

function KpiPlot({points,referenceName}) {
  const x0=106,x1=866,y0=54,y1=414,cx=(x0+x1)/2,cy=(y0+y1)/2;
  const max=Math.max(.02,...points.flatMap(p=>[Math.abs(p.nominal),Math.abs(p.margin??0)]))*1.16;
  const x=v=>cx+v/max*(x1-x0)/2, y=v=>cy-v/max*(y1-y0)/2;
  const regions=[{x:x0,y:y0,region:"unfavourable",label:"Unfavourable"},{x:cx,y:y0,region:"favourable",label:"Favourable"},{x:x0,y:cy,region:"conditionalUnfavourable",label:"Conditional unfavourable"},{x:cx,y:cy,region:"conditionalFavourable",label:"Conditional favourable"}];
  return <svg viewBox="0 0 920 485" role="img" aria-label="Techno-economic and environmental influence map against R0" style={{width:"100%",maxWidth:960,background:"white",color:"#203247"}}>
    <text x={x0} y="22" fontSize="13" fill="#334155">◆ Monte Carlo case · ○ Deterministic only · □ R0</text>
    <text x={x0} y="40" fontSize="12" fill="#334155">Robustness reflects observed samples, not guaranteed worst-case bounds.</text>
    {regions.map(r=><g key={r.region}><rect x={r.x} y={r.y} width={(x1-x0)/2} height={(y1-y0)/2} fill={influenceRegions[r.region].fill}/><text x={r.x+(x1-x0)/4} y={r.y+23} textAnchor="middle" fill={influenceRegions[r.region].color} fontSize="15" fontWeight="bold">{r.label}</text></g>)}
    {[-1,-.5,0,.5,1].map(t=><g key={t} fill="#334155" fontSize="12"><line x1={x(t*max)} y1={y0} x2={x(t*max)} y2={y1} stroke={t===0?"#334155":"#cbd5e1"}/><line x1={x0} y1={y(t*max)} x2={x1} y2={y(t*max)} stroke={t===0?"#334155":"#cbd5e1"}/><text x={x(t*max)} y={y1+21} textAnchor="middle">{fmt(t*max,3)}</text><text x={x0-9} y={y(t*max)+4} textAnchor="end">{fmt(t*max,3)}</text></g>)}
    <rect x={cx-8} y={cy-8} width="16" height="16" fill="white" stroke="#1e293b" strokeWidth="2"><title>{referenceName+" (R0)"}</title></rect><text x={cx+12} y={cy-13} fontSize="12" fontWeight="bold">R0</text>
    {Object.values(points.reduce((groups,p)=>{const key=JSON.stringify([p.nominal,p.margin]);(groups[key]??=[]).push(p);return groups;},{})).map(group=>{
      const p=group[0],px=x(p.nominal),py=y(p.margin??0),color=influenceRegions[p.region].color;
      const title=group.map(c=>c.id+" · "+c.name+" · "+region(c)+" · ΔP "+fmt(c.nominal)+" · margin "+fmt(c.margin)).join("\n");
      return <g key={p.id}>{p.draws?<path d={`M ${px} ${py-9} l 9 9 -9 9 -9 -9 Z`} fill="white" stroke={color} strokeWidth="2.5"><title>{title}</title></path>:<circle cx={px} cy={py} r="7" stroke={color} strokeWidth="2.5" fill="white"><title>{title}</title></circle>}<text x={px+(px>cx? -13:13)} y={py-10} textAnchor={px>cx?"end":"start"} fill={color} fontSize="12" fontWeight="bold">{group.map(c=>c.id).join(", ")}</text></g>;
    })}
    <text x={cx} y="470" fontSize="14" textAnchor="middle">Nominal weighted KPI improvement ΔP</text><text transform={`translate(22 ${cy}) rotate(-90)`} fontSize="14" textAnchor="middle">Empirical robustness margin</text>
  </svg>;
}

export default function KpiInfluenceStudy({reference,result,scenarioName,busy=false}) {
  const [weights,setWeights]=useState({...DEFAULT_KPI_WEIGHTS});
  const [cases,setCases]=useState([]);
  const [name,setName]=useState("");
  const [error,setError]=useState("");
  const next=useRef(1);
  const evaluation=useMemo(()=>{
    try {validateKpiWeights(weights);return {points:cases.map(p=>scoreKpiCase(p,reference,weights)),error:""};}
    catch(e){return {points:[],error:e.message};}
  },[cases,reference,weights]);
  let captureError="";
  try {
    if(!busy && reference?.result && result) captureKpiCase(reference,result,"validation");
    else captureError=busy?"Wait for the current simulation to finish.":"Load R0 and a completed analysed simulation.";
  }catch(e){captureError=e.message;}
  function capture(){
    try{
      validateKpiWeights(weights);
      const label=name.trim()||[scenarioName||"Current route",result?.simulation_case?.name||"As-is"].join(" · ");
      const point=captureKpiCase(reference,result,label);
      const id="K"+next.current++;
      setCases(previous=>[...previous,{...point,id}]);
      setName("");setError("");
    }catch(e){setError(e.message);}
  }
  const points=evaluation.points;
  return <section className="chart-card" style={{marginTop:16}}><RouteSectionDisclosure title="Techno-Economic and Environmental Influence Map">
    {!reference?.result?<p>Load a saved Reference Scenario (R0) to compare manufacturing KPI results. The scientific influence map remains independent.</p>:<>
      <p>Common KPI reference (R0): <strong>{reference.name||"Captured reference"}</strong>. Each point uses a completed manufacturing simulation; the four objectives and importance apply equally to all plotted cases.</p>
      <table className="results-table"><thead><tr><th>Performance objective</th><th>Goal</th><th>Importance (%)</th></tr></thead><tbody>
        {KPI_OBJECTIVES.map(o=><tr key={o.key}><th scope="row">{o.label} ({o.unit})</th><td>Minimize</td><td><input aria-label={o.label+" importance (%)"} type="number" min="0" max="100" step="any" value={weights[o.key]} onChange={e=>setWeights(w=>({...w,[o.key]:e.target.value}))}/></td></tr>)}
      </tbody><tfoot><tr><th>Total importance</th><td/><td><strong>{fmt(Object.values(weights).reduce((a,v)=>a+Number(v||0),0),3)}%</strong></td></tr></tfoot></table>
      <button type="button" onClick={()=>setWeights({...DEFAULT_KPI_WEIGHTS})}>Reset default importance</button>
      {evaluation.error&&<p role="alert">{evaluation.error}</p>}
      <p>Positive ΔP means lower weighted KPI burden against R0. Per-kWh values use the battery energy actually produced, not factory energy consumed. Equipment count is absolute; compare equal production targets for like-for-like sizing.</p>
      <label>Case name (optional) <input value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. sALD · J1" maxLength="200"/></label>
      {" "}<button type="button" disabled={!!captureError||!!evaluation.error||cases.length>=MAX_CASES} onClick={capture}>Plot displayed KPI result</button>
      {captureError&&<p role="status">{captureError}</p>}{error&&<p role="alert">{error}</p>}
      {cases.length>=MAX_CASES&&<p role="status">Remove a captured case before adding another (maximum {MAX_CASES} per comparison).</p>}
      <p>Capture uses the displayed completed result, not unsimulated route edits. Load or simulate another scenario, then capture its result without clearing the existing points. Cases are held in this Route Builder session; changing R0 resets the map. A deterministic-only point is shown on the horizontal axis without an uncertainty margin.</p>
      <FigureDownload filename="techno-economic-environmental-influence-map"><KpiPlot points={points} referenceName={reference.name||"Captured reference"}/></FigureDownload>
      {points.length>0&&<>
        <p>For Monte Carlo cases, ΔP is calculated on each aligned draw. Empirical margin uses the envelope of observed scores and the deterministic score. P5–P95 describes the central 90% of draws, not a guarantee or confidence interval. R0 remains fixed.</p>
        <div style={{overflowX:"auto"}}><table className="results-table"><thead><tr>{["Case","Nominal ΔP","P5","P50","P95","Observed envelope","Empirical margin","Favourable draws","Region","KPI contributions","Action"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
          {points.map(p=><tr key={p.id}><th>{p.id} · {p.name}<div>{p.draws?`${p.mode} · ${p.iterations} draws · seed ${p.seed??"—"}`:"Deterministic only"}</div>{p.differentOutput&&<small>Different production output</small>}</th><td>{fmt(p.nominal)}</td><td>{fmt(p.p5)}</td><td>{fmt(p.p50)}</td><td>{fmt(p.p95)}</td><td>{p.draws?fmt(p.lower)+" – "+fmt(p.upper):"—"}</td><td>{fmt(p.margin)}</td><td>{pct(p.favourableShare)}</td><td style={{color:influenceRegions[p.region].color,background:influenceRegions[p.region].fill}}>{region(p)}</td><td><details><summary>View KPI breakdown</summary>{p.contributions.map(o=><p key={o.key}>{o.label}: {fmt(o.reference,6)} → {fmt(o.current,6)} {o.unit}; signed improvement {pct(o.improvement)}; weight {fmt(o.weight,2)}%; contribution {fmt(o.weighted)}</p>)}<p>Production: {fmt(p.referenceOutput,2)} → {fmt(p.output,2)} kWh/day.</p></details></td><td><button type="button" aria-label={"Remove KPI case "+p.id} onClick={()=>setCases(old=>old.filter(c=>c.id!==p.id))}>Remove</button></td></tr>)}
        </tbody></table></div>
        <ResultsDownload filename="techno-economic-environmental-kpi-comparison" label="Download KPI influence points (Excel)" sheets={()=>kpiStudySheets(points,reference,weights)}/>
      </>}
      {cases.length>0&&<button type="button" onClick={()=>{setCases([]);setError("");}}>Clear KPI influence map</button>}
    </>}
  </RouteSectionDisclosure></section>;
}
