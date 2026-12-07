"use client";

import dynamic from "next/dynamic";

// three.js reads `window` when it loads, and is big: load it only here, only in the browser.
const Experience = dynamic(() => import("./Experience"), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-screen items-center justify-center bg-[#FDF6F0] text-sm text-[#8A83A0]">Building the campus…</div>
  ),
});

export default function Entry() {
  return <Experience />;
}
