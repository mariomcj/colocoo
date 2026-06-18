import fs from "fs";
import { XMLParser } from "fast-xml-parser";

interface Point3D {
  lng: number;
  lat: number;
  alt: number;
}

function parseCoordinates(str: string): Point3D[] {
  if (!str) return [];
  return str.trim().split(/\s+/).map(part => {
    const coords = part.split(",").map(Number);
    return {
      lng: coords[0] || 0,
      lat: coords[1] || 0,
      alt: coords[2] || 0
    };
  });
}

function run() {
  const kmlText = fs.readFileSync("src/map_data.kml", "utf-8");
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_"
  });
  const result = parser.parse(kmlText);
  const folders = result.kml?.Document?.Folder;
  const folderArray = Array.isArray(folders) ? folders : [folders];
  const poligonos = folderArray[2];
  const polyPlacemarks = Array.isArray(poligonos.Placemark) ? poligonos.Placemark : [poligonos.Placemark];

  console.log(`Total Polygon Placemarks: ${polyPlacemarks.length}`);
  let totalVertices = 0;
  polyPlacemarks.forEach((pm: any, i: number) => {
    // A KML polygon can have outerBoundaryIs -> LinearRing -> coordinates
    const outerBoundary = pm.Polygon?.outerBoundaryIs?.LinearRing?.coordinates;
    const parsed = parseCoordinates(outerBoundary);
    totalVertices += parsed.length;
    if (i === 0) {
      console.log("Sample Polygon Name:", pm.name);
      console.log("Sample Polygon Outer Boundary length:", parsed.length);
      console.log("Sample Polygon sample coords:", parsed.slice(0, 3));
    }
  });

  console.log(`Total vertices in all polygons: ${totalVertices}`);
}

run();
