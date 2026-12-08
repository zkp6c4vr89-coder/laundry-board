import type { MetadataRoute } from "next";

// Lets phones "Add to Home Screen". iPhones only allow push for installed apps.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "UniFlow",
    short_name: "UniFlow",
    description: "Live washer and dryer timers for University of Nottingham Malaysia",
    start_url: "/",
    display: "standalone",
    background_color: "#0a0a0a",
    theme_color: "#0a0a0a",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
