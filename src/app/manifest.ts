import type { MetadataRoute } from "next";

// Lets phones "Add to Home Screen". iPhones only allow push for installed apps.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Laundry board",
    short_name: "Laundry",
    description: "Live washer and dryer timers",
    start_url: "/",
    display: "standalone",
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
