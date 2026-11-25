import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { useState } from "react";
import { MapPane } from "./MapPane.tsx";
import { Sidebar } from "./Sidebar.tsx";

export function App() {
  const [style, setStyle] = useState<StyleSpecification | null>(null);
  return (
    <div className="app">
      <Sidebar onStyle={setStyle} />
      <MapPane style={style} />
    </div>
  );
}
