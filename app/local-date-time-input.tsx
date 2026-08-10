"use client";

type Props = {
 value?: string | null;
 onChange: (value: string | null) => void;
};

function toLocalInputValue(value?: string | null) {
 if (!value) return "";
 const date = new Date(value);
 if (Number.isNaN(date.getTime())) return "";
 const pad = (number: number) => String(number).padStart(2, "0");
 return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function LocalDateTimeInput({value,onChange}: Props) {
 return <span className="local-date-time-input">
  <input
   lang="en-US"
   type="datetime-local"
   value={toLocalInputValue(value)}
   onChange={event=>onChange(event.target.value?new Date(event.target.value).toISOString():null)}
  />
  {value&&<small>{new Date(value).toLocaleString("en-US",{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",hour12:true})}</small>}
 </span>;
}
