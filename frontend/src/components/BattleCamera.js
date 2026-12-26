"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Crosshair, Minus, Plus } from "lucide-react";
import "@/styles/battle-camera.css";

export default function BattleCamera({ children, large, selected }) {
  const viewport = useRef(null);
  const field = useRef(null);
  const drag = useRef(null);
  const suppressClick = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [points, setPoints] = useState([]);
  const [frame, setFrame] = useState({});
  const previous = useRef(selected);

  function track() {
    const v = viewport.current;
    if (!v?.scrollWidth) return;
    setFrame({ left: 100*v.scrollLeft/v.scrollWidth+"%", top: 100*v.scrollTop/v.scrollHeight+"%",
      width: 100*v.clientWidth/v.scrollWidth+"%", height: 100*v.clientHeight/v.scrollHeight+"%" });
  }

  useLayoutEffect(() => {
    const terrain = field.current;
    const measure = () => {
      const bounds = terrain.getBoundingClientRect();
      if (!bounds.width) return;
      const nodes = [...terrain.querySelectorAll("[data-base-key]")];
      setPoints(nodes.map(node => {
        const box = node.querySelector(".battle-node__crest").getBoundingClientRect();
        return { key: node.dataset.baseKey, active: node.dataset.attacked === "true",
          x: 100*(box.left + box.width/2 - bounds.left)/bounds.width,
          y: 100*(box.top + box.height/2 - bounds.top)/bounds.height };
      }));
      track();
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(measure);
    sizes.observe(terrain);
    sizes.observe(viewport.current);
    const observeNodes = () => terrain.querySelectorAll("[data-base-key]").forEach(node => sizes.observe(node));
    observeNodes();
    const mutations = new MutationObserver(() => { observeNodes(); measure(); });
    mutations.observe(terrain, { subtree: true, attributes: true, attributeFilter: ["data-attacked","data-base-key"], childList: true });
    return () => { mutations.disconnect(); sizes.disconnect(); };
  }, [zoom]);

  function move(x, y) {
    const v = viewport.current;
    v.scrollTo?.({ left: x*v.scrollWidth - v.clientWidth/2, top: y*v.scrollHeight - v.clientHeight/2 });
  }
  const lastZoom = useRef(zoom);
  useLayoutEffect(() => {
    const changed = lastZoom.current !== zoom;
    const target = points.find(p => p.key === selected);
    if (changed && zoom === 1) move(0,0);
    else if (target && (changed || previous.current !== selected)) move(target.x/100,target.y/100);
    previous.current = selected;
    lastZoom.current = zoom;
  }, [selected, zoom, points]);

  function pan(event) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId || !event.buttons) return;
    const dx = event.clientX-start.x, dy = event.clientY-start.y;
    if (!suppressClick.current && Math.hypot(dx,dy) < 6) return;
    suppressClick.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.scrollLeft = start.left-dx;
    event.currentTarget.scrollTop = start.top-dy;
  }

  return <>
    <div className="camera-tools" role="group" aria-label="Map camera">
      <button type="button" aria-label="Zoom out" disabled={zoom === 1} onClick={() => setZoom(zoom-.25)}><Minus size={16}/></button>
      <span>{zoom*100}%</span>
      <button type="button" aria-label="Zoom in" disabled={zoom === 2} onClick={() => setZoom(zoom+.25)}><Plus size={16}/></button>
      <button type="button" onClick={() => { setZoom(1); move(0,0); }}><Crosshair size={16}/> Reset view</button>
    </div>
    <div className="camera-window" ref={viewport} tabIndex={0} role="group" aria-label="Map viewport"
      onScroll={track} onPointerDown={event => {
        suppressClick.current = false;
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        drag.current = { id:event.pointerId, x:event.clientX, y:event.clientY,
          left:event.currentTarget.scrollLeft, top:event.currentTarget.scrollTop };
      }} onPointerMove={pan} onPointerUp={() => { drag.current=null; }} onPointerCancel={() => { drag.current=null; }}
      onClickCapture={event => {
        if (suppressClick.current && event.detail) { event.preventDefault(); event.stopPropagation(); }
        suppressClick.current = false;
      }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        const delta = { ArrowLeft:[-80,0], ArrowRight:[80,0], ArrowUp:[0,-80], ArrowDown:[0,80] }[event.key];
        if (delta) { event.preventDefault(); event.currentTarget.scrollBy?.(...delta); }
      }}>
      <div className="battle-field__terrain" ref={field} style={{ zoom, width: zoom * 100 + "%" }}>
        {children}
        <svg className="camera-routes" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          {points.filter(p=>p.active).map(({key,x,y}) => {
            const start = key[0] === "a" ? 75 : 25;
            return <path key={key} data-side={key[0] === "a" ? "b":"a"} vectorEffect="non-scaling-stroke"
              d={`M${start} 4 Q50 ${y*.3} ${x} ${y}`} />;
          })}
        </svg>
      </div>
    </div>
    {large && <button type="button" className="camera-overview" aria-label="Minimap · center on selected base"
      onClick={event => {
        const box = event.currentTarget.getBoundingClientRect();
        const target = points.find(p=>p.key===selected);
        if (event.detail) move((event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height);
        else if (target) move(target.x/100,target.y/100);
      }}>
      {points.map(p=><i key={p.key} data-side={p.key[0]} data-live={p.active} data-selected={p.key===selected}
        style={{left:p.x+"%",top:p.y+"%"}} />)}
      <span style={frame} />
    </button>}
  </>;
}
