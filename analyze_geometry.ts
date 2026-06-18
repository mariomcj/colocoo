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

function getDistance(p1: { lng: number; lat: number }, p2: { lng: number; lat: number }): number {
  // Haversine distance in km
  const R = 6371; // Earth's radius in km
  const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
  const dLng = ((p2.lng - p1.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((p1.lat * Math.PI) / 180) *
      Math.cos((p2.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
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

  const extremos = folderArray[0];
  const eixo = folderArray[1];
  const poligonos = folderArray[2];

  console.log("Analyzing extremos...");
  const points: any[] = [];
  const oaePlacemarks = Array.isArray(extremos.Placemark) ? extremos.Placemark : [extremos.Placemark];
  oaePlacemarks.forEach((pm: any) => {
    const coordsStr = pm.Point?.coordinates;
    const parsed = parseCoordinates(coordsStr)[0];
    const dataArr = pm.ExtendedData?.Data || [];
    const fields: Record<string, string> = {};
    (Array.isArray(dataArr) ? dataArr : [dataArr]).forEach((d: any) => {
      fields[d["@_name"]] = d.value?.toString().trim() || "";
    });
    points.push({
      coordinates: parsed,
      fields
    });
  });
  console.log(`Extracted ${points.length} bridge points.`);
  console.log("Sample point:", JSON.stringify(points[0], null, 2));

  console.log("\nAnalyzing eixo...");
  const lines: any[] = [];
  const eixoPlacemarks = Array.isArray(eixo.Placemark) ? eixo.Placemark : [eixo.Placemark];
  eixoPlacemarks.forEach((pm: any) => {
    const coordsStr = pm.LineString?.coordinates;
    const path = parseCoordinates(coordsStr);
    const dataArr = pm.ExtendedData?.Data || [];
    const fields: Record<string, string> = {};
    (Array.isArray(dataArr) ? dataArr : [dataArr]).forEach((d: any) => {
      fields[d["@_name"]] = d.value?.toString().trim() || "";
    });
    lines.push({
      coordinates: path,
      fields
    });
  });
  console.log(`Extracted ${lines.length} road lines.`);
  console.log("Sample line with", lines[0].coordinates.length, "points.");
  console.log("Sample line meta:", JSON.stringify(lines[0].fields, null, 2));

  // Let's check distances between bridge points and road lines
  console.log("\nChecking proximity of bridge points to road lines...");
  let minD = Infinity;
  let maxD = -Infinity;
  points.forEach((pt) => {
    let localMin = Infinity;
    lines.forEach((line) => {
      line.coordinates.forEach((vertex: any) => {
        const d = getDistance(pt.coordinates, vertex);
        if (d < localMin) localMin = d;
      });
    });
    if (localMin < minD) minD = localMin;
    if (localMin > maxD) maxD = localMin;
  });
  console.log(`Min distance of a bridge point to any road vertex: ${minD.toFixed(4)} km`);
  console.log(`Max distance of a bridge point to its closest road vertex: ${maxD.toFixed(4)} km`);
}

run();
