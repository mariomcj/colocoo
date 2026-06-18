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
  const R = 6371; // km
  const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
  const dLng = ((p2.lng - p1.lng) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos((p1.lat * Math.PI) / 180) * Math.cos((p2.lat * Math.PI) / 180) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2);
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
  const eixo = folderArray[1];
  const eixoPlacemarks = Array.isArray(eixo.Placemark) ? eixo.Placemark : [eixo.Placemark];

  // We are going to find all vertices in the road network and identify unique nodes.
  // Snapping nodes that are closer than epsilon (e.g. 50 meters, i.e., 0.05 km)
  const epsilon = 0.05; // 50m
  const vertices: Point3D[] = [];
  const lines: Point3D[][] = [];

  eixoPlacemarks.forEach((pm: any) => {
    const coordsStr = pm.LineString?.coordinates;
    const path = parseCoordinates(coordsStr);
    lines.push(path);
    path.forEach(v => vertices.push(v));
  });

  console.log(`Total vertices in lines: ${vertices.length}`);
  console.log(`Total LineStrings: ${lines.length}`);

  // Group vertices into unique node IDs by snapping
  const uniqueNodes: { id: number; lng: number; lat: number }[] = [];
  const vertexToNodeId: number[] = [];

  vertices.forEach((v) => {
    let found = -1;
    // can we find a matching unique node?
    for (let j = 0; j < uniqueNodes.length; j++) {
      if (getDistance(v, uniqueNodes[j]) < epsilon) {
        found = j;
        break;
      }
    }
    if (found === -1) {
      const id = uniqueNodes.length;
      uniqueNodes.push({ id, lng: v.lng, lat: v.lat });
      vertexToNodeId.push(id);
    } else {
      vertexToNodeId.push(found);
    }
  });

  console.log(`Snapped to ${uniqueNodes.length} unique nodes using epsilon = ${epsilon} km.`);

  // Build graph
  const adj: Record<number, { to: number; weight: number }[]> = {};
  for (let i = 0; i < uniqueNodes.length; i++) {
    adj[i] = [];
  }

  let globalVertexIdx = 0;
  lines.forEach((line) => {
    for (let k = 0; k < line.length - 1; k++) {
      const uIdx = vertexToNodeId[globalVertexIdx + k];
      const vIdx = vertexToNodeId[globalVertexIdx + k + 1];
      const dist = getDistance(line[k], line[k+1]);
      if (uIdx !== vIdx) {
        // check if edge already exists, if not, add
        if (!adj[uIdx].some(e => e.to === vIdx)) {
          adj[uIdx].push({ to: vIdx, weight: dist });
        }
        if (!adj[vIdx].some(e => e.to === uIdx)) {
          adj[vIdx].push({ to: uIdx, weight: dist });
        }
      }
    }
    globalVertexIdx += line.length;
  });

  // Check how many connected components are in the graph to see connectivity
  const visited = new Set<number>();
  let components = 0;
  for (let i = 0; i < uniqueNodes.length; i++) {
    if (!visited.has(i)) {
      components++;
      // BFS/DFS
      const queue = [i];
      visited.add(i);
      while (queue.length > 0) {
        const curr = queue.shift()!;
        adj[curr].forEach(edge => {
          if (!visited.has(edge.to)) {
            visited.add(edge.to);
            queue.push(edge.to);
          }
        });
      }
    }
  }

  console.log(`The snapped road network graph has ${components} connected components.`);
}

run();
