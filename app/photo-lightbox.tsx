"use client";

import {useEffect} from "react";
import "./photo-lightbox.css";
import {Icon} from "./theme/icons";

export default function PhotoLightbox({url,downloadUrl,caption,meta,close}:{url:string;downloadUrl:string;caption:string;meta:string;close:()=>void}){
 useEffect(()=>{const key=(event:KeyboardEvent)=>{if(event.key==="Escape")close()};const previous=document.body.style.overflow;document.body.style.overflow="hidden";window.addEventListener("keydown",key);return()=>{document.body.style.overflow=previous;window.removeEventListener("keydown",key)}},[close]);
 return <div className="service-photo-viewer" role="dialog" aria-modal="true" aria-label={`Full photo: ${caption}`}>
  <button className="service-photo-viewer-backdrop" onClick={close} aria-label="Close full photo"/>
  <section className="ds-lightbox"><header><div><b>{caption}</b><span>{meta}</span></div><div>{downloadUrl&&<a className="ds-lightbox-btn" href={downloadUrl} target="_blank" rel="noreferrer">Download</a>}<button className="ds-lightbox-btn" onClick={close} aria-label="Close full photo"><Icon name="close" size={18}/></button></div></header><div className="service-photo-viewer-image"><img src={url} alt={caption}/></div></section>
 </div>
}
