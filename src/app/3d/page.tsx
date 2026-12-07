import type { Metadata } from "next";
import Entry from "@/components/3d/Entry";

export const metadata: Metadata = {
  title: "Laundry board · 3D campus",
  description: "Fly around the campus and into the laundry rooms to see live washer and dryer timers.",
};

export default function ThreeDPage() {
  return <Entry />;
}
