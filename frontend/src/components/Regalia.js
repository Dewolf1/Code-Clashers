import { Crown, Flame, Snowflake, Sparkles, ShieldCheck, Zap } from "lucide-react";
import "@/styles/regalia.css";

// Each crest is drawn as two mirrored, faceted halves around the center line.
const portraits = {
  lynx: ["#3dbcd6","#d9fcff","50,17 33,22 14,1 17,36 7,51 16,50 9,68 22,64 28,80 50,91",
    "14,1 31,27 20,36","10,66 27,48 39,62 50,75 50,91 29,77 22,61","19,39 43,47 41,56 29,53","50,17 31,25 45,35 32,33 50,51"],
  bear: ["#838ac4","#faf1ff","50,15 30,19 21,11 10,14 6,28 14,38 8,59 22,81 50,93",
    "12,20 22,17 28,25 15,34","13,57 25,35 31,56 50,64 50,91 26,78","21,41 42,46 40,55 29,53","50,15 29,23 39,32 50,60"],
  fox: ["#ff7926","#ffce71","50,25 38,22 12,6 18,42 10,54 33,69 50,90",
    "12,6 38,26 24,38","10,54 34,51 50,81 50,90 34,72","24,42 43,50 44,59 32,56","50,25 35,33 50,65"],
  wolf: ["#6589b3","#d5ecff","50,16 32,23 20,5 13,40 6,66 22,62 17,78 50,95",
    "20,5 29,32 17,42","10,63 27,50 32,61 50,75 50,95 25,72 30,67","21,38 44,47 40,55 30,52","50,16 32,26 46,53 50,67"],
  owl: ["#24b1ca","#bdffff","50,20 8,13 16,42 14,62 24,76 50,92",
    "8,13 50,27 50,44","14,54 36,67 50,58 50,88 27,72","16,34 30,32 47,44 44,58 29,62 19,52","50,21 31,26 50,48"],
  lion: ["#d6720c","#ffe28a","50,4 29,11 9,29 14,43 5,61 16,58 18,73 50,98",
    "9,29 30,32 21,48","50,12 28,22 23,42 33,65 50,84","25,36 44,43 43,51 34,51","50,12 30,29 45,46 50,57"],
  raven: ["#7857d0","#dcabff","50,8 21,21 10,48 19,43 9,71 25,63 21,84 50,93",
    "21,21 50,8 33,33 10,48","9,71 37,52 23,76 34,69 50,93 29,79 21,84 25,63","18,39 44,43 41,54 30,51","50,10 28,31 50,43"],
  dragon: ["#1ea57a","#aaffc2","50,16 35,24 15,2 19,35 5,25 15,53 6,49 22,73 32,67 38,87 50,94",
    "15,2 42,33 30,43 20,30","5,25 34,47 18,46 28,61 6,49 23,71 32,63 50,89 50,93 36,85 30,69 22,73 15,53","19,38 44,49 42,56 30,54","50,16 34,34 48,52 50,70"],
};

function Portrait({ id }) {
  const [base,light,outline,ear,cheek,eye,brow] = portraits[id];
  const bird = id === "owl" || id === "raven";
  return <svg viewBox="0 0 100 100" aria-hidden="true">
    {[false,true].map(mirror => <g key={String(mirror)} transform={mirror ? "translate(100 0) scale(-1 1)" : undefined}>
      <polygon points={outline} fill={base} stroke={light} strokeWidth=".8" />
      <polygon points={outline} fill="#050c1d" opacity={mirror ? ".38" : ".13"} />
      <polygon points={ear} fill={id === "fox" || id === "wolf" ? "#291d30" : light} />
      <polygon points={cheek} fill={light} opacity={mirror ? ".73" : ".98"} />
      <polygon points={brow} fill={light} opacity={mirror ? ".48" : ".88"} />
      <polygon points={eye} fill="#0a101e" />
      {id === "owl" ? <><circle cx="33" cy="47" r="10" fill="#ffc154"/><circle cx="34" cy="47" r="6"/><circle cx="36" cy="44" r="2" fill="white"/></>
        : <path d={id === "lion" ? "M31 42L42 46L38 48Z" : "M29 46L41 50L38 53Z"} fill={id === "raven" ? "#ffba41" : "#f4ffff"} />}
      <path d={bird ? "M50 47L39 58L50 82Z" : "M50 50L34 68L50 83Z"} fill={mirror ? base : light}/>
      {!bird && <path d="M50 67L40 66L44 73L50 76Z" fill="#151220"/>}
    </g>)}
  </svg>;
}

export function Insignia({ badge }) {
  const Icon = {snow:Snowflake, starfall:Sparkles, vanguard:ShieldCheck, bolt:Zap, inferno:Flame, laurel:Crown}[badge.id];
  return <span className="reg-badge" data-id={badge.id} title={badge.name} role="img" aria-label={badge.name}><Icon strokeWidth={1.7} /></span>;
}

export function Regalia({ outfit, plain = false }) {
  const frame = plain ? "iron" : outfit.frame.id;
  const points = frame === "solar" ? 12 : frame === "halo" ? 16 : frame === "shard" ? 6 : 8;
  const ornament = {
    halo: "M51 12L60 3L69 12L60 20Z",
    shard: "M42 14L51 10L52 2L60 9L68 2L69 10L78 14L67 15L60 21L53 15Z",
    solar: "M49 13L53 4L60 10L67 4L71 13L60 17Z",
    frost: "M49 12L54 6L60 1L66 6L71 12L60 9Z",
    arcane: "M47 12L60 3L73 12L60 16Z",
  };
  return <span className="regalia" data-frame={frame} role="img" aria-label={plain ? outfit.avatar.name : outfit.avatar.name + " · " + outfit.frame.name}>
    <span className="reg-face"><Portrait id={outfit.avatar.id} /></span>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="46" fill="none" stroke="currentColor" strokeWidth="2"/>
      <circle cx="60" cy="60" r="49" fill="none" stroke="currentColor" strokeDasharray={frame === "arcane" ? "2 3" : "27 4"} opacity=".75"/>
      {frame !== "iron" && Array.from({length:points},(_,i)=>
        <g key={i} transform={`rotate(${i*360/points} 60 60)`}>
          <path d={ornament[frame]} fill="currentColor"/>
          <path d="M60 1L65 10L60 16L55 10Z" fill="#151926" stroke="currentColor"/>
          <path d="M60 5L62 10L60 13L58 10Z" fill="white"/>
        </g>)}
    </svg>
  </span>;
}
