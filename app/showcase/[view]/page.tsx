"use client";

import { useParams } from "next/navigation";
import TourPages from "../tour-pages";
import "../tour-pages.css";
import "./view.css";

export default function TourViewPage(){
 const params=useParams<{view:string}>();
 return <main className={`tour-only only-${params.view}`}><TourPages/></main>
}
