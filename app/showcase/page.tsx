"use client";
import { useEffect } from "react";

// The old static product tour moved to /demo.
export default function Showcase() {
  useEffect(() => {
    window.location.replace("/demo");
  }, []);
  return <a href="/demo">Open the product tour</a>;
}
