"use client";
import { companyTimeZone, zoneLabel } from "./company-time.mjs";


type Props={value?:string|null;onChange:(value:string|null)=>void};

function parts(value:string|Date,includeTime=true){
 const date=typeof value==="string"?new Date(value):value;
 const formatter=new Intl.DateTimeFormat("en-US",{timeZone:companyTimeZone(),year:"numeric",month:"2-digit",day:"2-digit",...(includeTime?{hour:"2-digit",minute:"2-digit",hourCycle:"h23"}: {})});
 return Object.fromEntries(formatter.formatToParts(date).filter(x=>x.type!=="literal").map(x=>[x.type,x.value])) as Record<string,string>;
}

export function toCareInputValue(value?:string|null){
 if(!value||Number.isNaN(new Date(value).getTime()))return "";
 const p=parts(value);
 return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function careInputToIso(value:string){
 const match=value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
 if(!match)return new Date(value).toISOString();
 const desired=Date.UTC(+match[1],+match[2]-1,+match[3],+match[4],+match[5]);
 let guess=desired;
 for(let i=0;i<2;i++){
  const p=parts(new Date(guess));
  const shown=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);
  guess+=desired-shown;
 }
 return new Date(guess).toISOString();
}

export function formatCareDateTime(value?:string|null,options?:Intl.DateTimeFormatOptions){
 if(!value)return "Not scheduled";
 return new Date(value).toLocaleString("en-US",{timeZone:companyTimeZone(),...(options||{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",hour12:true})});
}

export default function LocalDateTimeInput({value,onChange}:Props){return <span className="local-date-time-input"><input lang="en-US" type="datetime-local" value={toCareInputValue(value)} onChange={event=>onChange(event.target.value?careInputToIso(event.target.value):null)}/>{value&&<small>{formatCareDateTime(value)} {zoneLabel()}</small>}</span>}
