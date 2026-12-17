"use client";

import { memo, useState, useEffect } from "react";
import { ComposableMap, Geographies, Geography, Marker } from "react-simple-maps";
import { geoCentroid } from "d3-geo";
import { COUNTRY_CENTROIDS } from "@/utils/countryCentroids";

const geoUrl = "https://unpkg.com/world-atlas@2.0.2/countries-110m.json";

interface LiveMapProps {
  activeCountries: string[];
  /**
   * Level-2 ("stronger / group") light: subset of `activeCountries` with 2+ live
   * prayers or at least one live group prayer. Optional — without it every active
   * country keeps the original (level-1) look.
   */
  strongCountries?: string[];
}

// Map geography names (world-atlas 110m) → country picker names
const GEO_TO_PICKER: Record<string, string> = {
  "United States of America": "United States",
  "S. Sudan": "South Sudan",
  "Congo": "Republic of the Congo",
  "Dem. Rep. Congo": "DR Congo",
  "Côte d'Ivoire": "Ivory Coast",
  "eSwatini": "Eswatini",
  "Macedonia": "North Macedonia",
  "W. Sahara": "Western Sahara",
  "Fr. S. Antarctic Lands": "French Southern and Antarctic Lands",
  "Eq. Guinea": "Equatorial Guinea",
  "Central African Rep.": "Central African Republic",
  "Dominican Rep.": "Dominican Republic",
  "Bosnia and Herz.": "Bosnia and Herzegovina",
  "Solomon Is.": "Solomon Islands",
  "Falkland Is.": "Falkland Islands",
};

const LiveMap = ({ activeCountries, strongCountries = [] }: LiveMapProps) => {
  const [pulse, setPulse] = useState(false);

  useEffect(() => {
    const interval = setInterval(() => {
      setPulse((p) => !p);
    }, 800);
    return () => clearInterval(interval);
  }, []);

  const isCountryActive = (geoName: string) => {
    if (activeCountries.includes(geoName)) return true;
    if (geoName === "United States of America" && activeCountries.includes("United States")) return true;
    if (geoName === "South Korea" && activeCountries.includes("South Korea")) return true; 
    if (geoName === "United Kingdom" && activeCountries.includes("United Kingdom")) return true;
    if (geoName === "S. Sudan" && activeCountries.includes("South Sudan")) return true;
    if (geoName === "Congo" && activeCountries.includes("Republic of the Congo")) return true;
    if (geoName === "Dem. Rep. Congo" && activeCountries.includes("DR Congo")) return true;
    if (geoName === "Côte d'Ivoire" && activeCountries.includes("Ivory Coast")) return true;
    if (geoName === "eSwatini" && activeCountries.includes("Eswatini")) return true;
    if (geoName === "Macedonia" && activeCountries.includes("North Macedonia")) return true;
    if (geoName === "W. Sahara" && activeCountries.includes("Western Sahara")) return true;
    if (geoName === "Fr. S. Antarctic Lands" && activeCountries.includes("French Southern and Antarctic Lands")) return true;
    if (geoName === "Eq. Guinea" && activeCountries.includes("Equatorial Guinea")) return true;
    if (geoName === "Central African Rep." && activeCountries.includes("Central African Republic")) return true;
    if (geoName === "Dominican Rep." && activeCountries.includes("Dominican Republic")) return true;
    if (geoName === "Bosnia and Herz." && activeCountries.includes("Bosnia and Herzegovina")) return true;
    if (geoName === "Solomon Is." && activeCountries.includes("Solomon Islands")) return true;
    if (geoName === "Falkland Is." && activeCountries.includes("Falkland Islands")) return true;
    return false;
  };

  const isCountryStrong = (geoName: string) => {
    if (strongCountries.length === 0) return false;
    if (strongCountries.includes(geoName)) return true;
    const alias = GEO_TO_PICKER[geoName];
    return !!alias && strongCountries.includes(alias);
  };

  return (
    <div className="w-full h-full flex items-center justify-center">
      <ComposableMap
        projectionConfig={{ scale: 150, center: [10, 0] }}
        width={800}
        height={500}
        style={{ width: "100%", height: "auto" }}
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <filter id="yellowGlow" x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="0" dy="0" stdDeviation="3" floodColor="#FFF000" floodOpacity="1" />
            <feDropShadow dx="0" dy="0" stdDeviation="10" floodColor="#FFB300" floodOpacity="0.8" />
          </filter>
          <radialGradient id="pinprickGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
            <stop offset="20%" stopColor="#FFF000" stopOpacity="1" />
            <stop offset="50%" stopColor="#FF9100" stopOpacity="0.8" />
            <stop offset="100%" stopColor="#FF9100" stopOpacity="0" />
          </radialGradient>
          {/* Level 2: warmer, more intense gold halo */}
          <filter id="goldGlowStrong" x="-80%" y="-80%" width="260%" height="260%">
            <feDropShadow dx="0" dy="0" stdDeviation="3.5" floodColor="#FFE14D" floodOpacity="1" />
            <feDropShadow dx="0" dy="0" stdDeviation="9" floodColor="#FFC107" floodOpacity="0.95" />
            <feDropShadow dx="0" dy="0" stdDeviation="18" floodColor="#FF9800" floodOpacity="0.75" />
          </filter>
          <radialGradient id="pinprickGlowStrong" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="1" />
            <stop offset="22%" stopColor="#FFF6C2" stopOpacity="1" />
            <stop offset="45%" stopColor="#FFC93C" stopOpacity="0.95" />
            <stop offset="75%" stopColor="#FF9800" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#FF9800" stopOpacity="0" />
          </radialGradient>
        </defs>
        <Geographies geography={geoUrl}>
          {({ geographies }) => (
            <>
              {geographies.map((geo) => {
                const geoName = geo.properties.name;
                const isMatch = isCountryActive(geoName);
                const isStrong = isMatch && isCountryStrong(geoName);
                
                const activeFill = isStrong
                  ? (pulse ? "#FFFDF2" : "#FFE082")
                  : (pulse ? "#FFFFFF" : "#FFF59D");
                const activeStroke = isStrong
                  ? (pulse ? "#FFFFFF" : "#FFC107")
                  : (pulse ? "#FFFFFF" : "#FFEA00");
                const activeStrokeWidth = isStrong ? (pulse ? 2.5 : 1.5) : (pulse ? 2 : 1);
                const activeFilter = isStrong ? "url(#goldGlowStrong)" : "url(#yellowGlow)";
                
                return (
                  <Geography
                    key={geo.rsmKey}
                    geography={geo}
                    fill={isMatch ? activeFill : "#1e3a5f"}
                    stroke={isMatch ? activeStroke : "#0B2B5A"}
                    strokeWidth={isMatch ? activeStrokeWidth : 0.5}
                    filter={isMatch ? activeFilter : "none"}
                    style={{
                      default: { outline: "none", filter: isMatch ? activeFilter : "none", transition: "all 0.8s ease-in-out" },
                      hover: { fill: isMatch ? activeFill : "#2a4d7d", outline: "none", transition: "all 250ms" },
                      pressed: { outline: "none" },
                    }}
                  />
                );
              })}
              {activeCountries.map((country) => {
                // Try to find the geography in 110m.json
                const geo = geographies.find((g) => {
                  const geoName = g.properties.name;
                  if (geoName === country) return true;
                  if (country === "United States" && geoName === "United States of America") return true;
                  if (country === "South Korea" && geoName === "South Korea") return true;
                  if (country === "United Kingdom" && geoName === "United Kingdom") return true;
                  if (country === "Equatorial Guinea" && geoName === "Eq. Guinea") return true;
                  if (country === "DR Congo" && geoName === "Dem. Rep. Congo") return true;
                  if (country === "Central African Republic" && geoName === "Central African Rep.") return true;
                  if (country === "Dominican Republic" && geoName === "Dominican Rep.") return true;
                  if (country === "Bosnia and Herzegovina" && geoName === "Bosnia and Herz.") return true;
                  if (country === "Solomon Islands" && geoName === "Solomon Is.") return true;
                  if (country === "Falkland Islands" && geoName === "Falkland Is.") return true;
                  if (country === "South Sudan" && geoName === "S. Sudan") return true;
                  if (country === "Republic of the Congo" && geoName === "Congo") return true;
                  if (country === "Ivory Coast" && geoName === "Côte d'Ivoire") return true;
                  if (country === "Eswatini" && geoName === "eSwatini") return true;
                  if (country === "North Macedonia" && geoName === "Macedonia") return true;
                  if (country === "Western Sahara" && geoName === "W. Sahara") return true;
                  if (country === "French Southern and Antarctic Lands" && geoName === "Fr. S. Antarctic Lands") return true;
                  return false;
                });
                
                let centroid: [number, number] | null = null;
                
                if (COUNTRY_CENTROIDS[country]) {
                  centroid = COUNTRY_CENTROIDS[country];
                } else if (geo) {
                  const c = geoCentroid(geo);
                  if (!isNaN(c[0]) && !isNaN(c[1])) {
                    centroid = c;
                  }
                }
                
                if (!centroid) return null;

                if (strongCountries.includes(country)) {
                  // Level 2: stronger halo, brighter core + slowly pulsing concentric beacon rings
                  return (
                    <Marker key={`marker-${country}`} coordinates={centroid}>
                      {[0, 1.6].map((delay) => (
                        <circle
                          key={delay}
                          r={8}
                          fill="none"
                          stroke="#FFD54F"
                          strokeWidth={2.5}
                          opacity={0}
                          style={{ pointerEvents: "none" }}
                        >
                          <animate attributeName="r" values="8;34" dur="3.2s" begin={`${delay}s`} repeatCount="indefinite" />
                          <animate attributeName="opacity" values="0.95;0" dur="3.2s" begin={`${delay}s`} repeatCount="indefinite" />
                          <animate attributeName="stroke-width" values="3;1" dur="3.2s" begin={`${delay}s`} repeatCount="indefinite" />
                        </circle>
                      ))}
                      <circle r={24} fill="url(#pinprickGlowStrong)" />
                      <circle r={6.5} fill="#FFFFFF" stroke="#FFE082" strokeWidth={1.5} />
                    </Marker>
                  );
                }
                
                return (
                  <Marker key={`marker-${country}`} coordinates={centroid}>
                    <circle r={18} fill="url(#pinprickGlow)" />
                    <circle r={5} fill="#FFFFFF" />
                  </Marker>
                );
              })}
            </>
          )}
        </Geographies>
      </ComposableMap>
    </div>
  );
};

export default memo(LiveMap);
