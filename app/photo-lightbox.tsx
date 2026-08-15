"use client";

import {useEffect} from "react";
import "./photo-lightbox.css";

export default function PhotoLightbox({url,downloadUrl,caption,meta,close}:{url:string;downloadUrl:string;caption:string;meta:string;close:()=>void}){
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key==="Escape")close()};const previous=document.body.style.overflow;document.body.style.overflow="hidden";window.addEventListener("keydown",key);return()=>{document.body.style.overflow=previous;window.removeEventListener("keydown",key)}},[close]);
 return <div className="photo-lightbox" role="dialog" aria-modal="true" aria-label={`Full photo: ${caption}`}>
  <button className="photo-lightbox-backdrop" onClick={close} aria-label="Close full photo"/>
  <section><header><div><b>{caption}</b><span>{meta}</span></div><div>{downloadUrl&&<a href={downloadUrl}>↓ Download</a>}<button onClick={close} aria-label="Close full photo">×</button></div></header><div className="photo-lightbox-image"><img src={url} alt={caption}/></div><footer><span>Pinch or zoom your browser to inspect details.</span>{downloadUrl&&<a href={downloadUrl}>Download original photo</a>}</footer></section>
 </div>
}
