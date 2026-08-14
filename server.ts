import express from "express";
import path from "path";
import fs from "fs";
import { execSync } from "child_process";
import { createServer as createViteServer } from "vite";
import {
  LatLng,
  haversineDistance,
  projectPointOnSegment,
  isPointInPolygon,
  distanceToPolygon,
  MinHeap
} from "./src/spatial_utils.js";

// Types for map data loading
interface MapDataNode {
  lng: number;
  lat: number;
}

interface MapDataBridge {
  id: string;
  name: string;
  id_n_s_oae: string;
  trecho: string;
  lng: number;
  lat: number;
  fields: Record<string, string>;
}

interface MapDataRoad {
  id: number;
  codigo_snv: string;
  codigo_br: string;
  superficie: string;
  administra: string;
  coords: LatLng[];
}

interface MapDataZone {
  id: number;
  rodovia: string;
  km: string;
  superficie: string;
  tipo_trx: string;
  cod_snv: string;
  administra: string;
  municipio: string;
  n_oac: string;
  n_conex_km?: string; // fallback
  n_conexoes: string;
  fd?: string;
  outerBoundary: LatLng[];
}

interface MapDataGraph {
  nodes: MapDataNode[];
  adj: Record<string, { to: number; weight: number; roadId: number; segmentIdx: number }[]>;
  lineToNodeMap: number[][];
}

interface MapData {
  bridges: MapDataBridge[];
  roads: MapDataRoad[];
  zones: MapDataZone[];
  graph: MapDataGraph;
}

const app = express();
const PORT = parseInt(process.env.PORT || "3012", 10);

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

let mapData: MapData | null = null;

// Initialize and pre-cache spatial calculations
function loadMapData() {
  console.log("Loading spatial data from JSON...");
  const dataPath = path.join(process.cwd(), "src", "map_data.json");
  let shouldCompile = false;

  if (!fs.existsSync(dataPath)) {
    console.log("src/map_data.json not found. Forcing compilation...");
    shouldCompile = true;
  } else {
    try {
      const raw = fs.readFileSync(dataPath, "utf-8");
      JSON.parse(raw);
    } catch (parseErr) {
      console.log("src/map_data.json is corrupted or incomplete. Forcing compilation...");
      shouldCompile = true;
    }
  }

  if (shouldCompile) {
    try {
      console.log("Executing fetch and compile scripts synchronously on-the-fly...");
      execSync("npx tsx fetch_and_inspect_kml.ts", { stdio: "inherit" });
      execSync("npx tsx compile_data.ts", { stdio: "inherit" });
      console.log("Successfully rebuilt map_data.json!");
    } catch (execErr: any) {
      console.error("Failed to run KML compilation on-the-fly:", execErr.message);
    }
  }

  try {
    const raw = fs.readFileSync(dataPath, "utf-8");
    mapData = JSON.parse(raw);
    console.log(`Successfully loaded ${mapData?.zones.length} zones, ${mapData?.roads.length} road lines, and ${mapData?.bridges.length} bridge points into memory.`);
  } catch (err: any) {
    console.error("CRITICAL ERROR loading compiled spatial data:", err.message);
  }
}

loadMapData();

function formatFaixaDominio(fd: string | undefined): string {
  if (!fd) return "";
  let clean = fd.trim();
  if (!clean) return "";

  // Replace all typical dashes with a standard hyphen with spaces around it
  clean = clean.replace(/[\u2013\u2014-]/g, " - ");

  // Standardize whitespace
  clean = clean.replace(/\s+/g, " ");

  // Convert any X LD or X LE to X m LD or X m LE
  // Handle numbers like 12,5 or 25, potentially with decimals
  clean = clean.replace(/([0-9,.]+)\s*(LD|LE)/gi, (match, num, label) => {
    return `${num} m ${label.toUpperCase()}`;
  });

  // Neat spacing around the hyphen
  clean = clean.replace(/\s*-\s*/g, " - ");

  return clean.trim();
}

// Core spatial query handler
function performSpatialQuery(lng: number, lat: number) {
  if (!mapData) {
    throw new Error("Map data has not been initialized or loaded on the server.");
  }
  const U: LatLng = { lng, lat };

  // 1. Polygon Zone matching
  let matchedZone: MapDataZone | null = null;
  let isStrictlyInside = false;
  let minZoneDistance = Infinity;

  // Let's do a strict PIP search
  for (const zone of mapData.zones) {
    if (isPointInPolygon(U, zone.outerBoundary)) {
      matchedZone = zone;
      isStrictlyInside = true;
      break;
    }
  }

  // Fallback: if not strictly inside any zone, find the closest zone
  if (!isStrictlyInside) {
    for (const zone of mapData.zones) {
      const d = distanceToPolygon(U, zone.outerBoundary);
      if (d < minZoneDistance) {
        minZoneDistance = d;
        matchedZone = zone;
      }
    }
  }

  // 2. Project User point onto closest road segment
  let closestRoadId = -1;
  let closestSegmentIdx = -1;
  let closestProjPoint: LatLng = U;
  let minRoadDistance = Infinity;
  let tU = 0;

  mapData.roads.forEach((road) => {
    for (let k = 0; k < road.coords.length - 1; k++) {
      const proj = projectPointOnSegment(U, road.coords[k], road.coords[k+1]);
      if (proj.dist < minRoadDistance) {
        minRoadDistance = proj.dist;
        closestRoadId = road.id;
        closestSegmentIdx = k;
        closestProjPoint = proj.point;
        tU = proj.t;
      }
    }
  });

  if (closestRoadId === -1) {
    throw new Error("Could not project query point onto any road in the network.");
  }

  // Get road snapped nodes
  const lineNodeIds = mapData.graph.lineToNodeMap[closestRoadId];
  const nodeA = lineNodeIds[closestSegmentIdx];
  const nodeB = lineNodeIds[closestSegmentIdx + 1];

  const roadLine = mapData.roads[closestRoadId];
  const segmentLen = haversineDistance(roadLine.coords[closestSegmentIdx], roadLine.coords[closestSegmentIdx + 1]);

  const distToA = tU * segmentLen;
  const distToB = (1 - tU) * segmentLen;

  // 3. Dijkstra from projected user point to all snapped nodes of the road network
  const numNodes = mapData.graph.nodes.length;
  const distances = new Array(numNodes).fill(Infinity);
  // Keep track of parents to reconstruct shortest path:
  // prev[node] = { fromNodeId, roadId, segmentIdx }
  const prev: Record<number, { from: number; roadId: number; segmentIdx: number } | null> = {};

  distances[nodeA] = distToA;
  distances[nodeB] = distToB;

  const heap = new MinHeap();
  heap.push({ node: nodeA, dist: distToA });
  heap.push({ node: nodeB, dist: distToB });

  while (heap.heap.length > 0) {
    const curr = heap.pop()!;
    if (curr.dist > distances[curr.node]) continue;

    const neighbors = mapData.graph.adj[curr.node.toString()] || [];
    for (const edge of neighbors) {
      const nextDist = curr.dist + edge.weight;
      if (nextDist < distances[edge.to]) {
        distances[edge.to] = nextDist;
        prev[edge.to] = { from: curr.node, roadId: edge.roadId, segmentIdx: edge.segmentIdx };
        heap.push({ node: edge.to, dist: nextDist });
      }
    }
  }

  // 4. Find the geographically closest bridge points to the user
  const bridgeCandidates = mapData.bridges.map((bridge) => {
    const geoDist = haversineDistance(U, { lng: bridge.lng, lat: bridge.lat });
    return { bridge, geoDist };
  }).sort((a, b) => a.geoDist - b.geoDist);

  let closestBridge: MapDataBridge | null = null;
  let minRoadDistanceToBridge = Infinity;
  let bestBridgeProj: {
    roadId: number;
    segmentIdx: number;
    point: LatLng;
    t: number;
    fromNode: "A" | "B" | "direct" | "C" | "D";
    directDist?: number;
    bridgeDistanceToRoad?: number;
  } | null = null;

  if (bridgeCandidates.length > 0) {
    // ALWAYS select the absolute geographically closest bridge to the user coordinate
    closestBridge = bridgeCandidates[0].bridge;

    let brClosestRoadId = -1;
    let brClosestSegmentIdx = -1;
    let brProjPoint: LatLng = { lng: closestBridge.lng, lat: closestBridge.lat };
    let brMinRoadDist = Infinity;
    let tBr = 0;

    // Fast search: project this closest bridge coordinate onto the road network
    mapData!.roads.forEach((road) => {
      for (let k = 0; k < road.coords.length - 1; k++) {
        const proj = projectPointOnSegment({ lng: closestBridge!.lng, lat: closestBridge!.lat }, road.coords[k], road.coords[k+1]);
        if (proj.dist < brMinRoadDist) {
          brMinRoadDist = proj.dist;
          brClosestRoadId = road.id;
          brClosestSegmentIdx = k;
          brProjPoint = proj.point;
          tBr = proj.t;
        }
      }
    });

    if (brClosestRoadId !== -1) {
      const brNodeIds = mapData!.graph.lineToNodeMap[brClosestRoadId];
      const nodeC = brNodeIds[brClosestSegmentIdx];
      const nodeD = brNodeIds[brClosestSegmentIdx + 1];

      const brRoadLine = mapData!.roads[brClosestRoadId];
      const brSegLen = haversineDistance(brRoadLine.coords[brClosestSegmentIdx], brRoadLine.coords[brClosestSegmentIdx + 1]);

      const distToC = tBr * brSegLen;
      const distToD = (1 - tBr) * brSegLen;

      // Standard road-distance paths:
      const pathThroughC = distances[nodeC] + distToC;
      const pathThroughD = distances[nodeD] + distToD;
      let finalDist = Math.min(pathThroughC, pathThroughD);
      let fromNode: "C" | "D" | "direct" = pathThroughC < pathThroughD ? "C" : "D";

      // Edge case check: what if the user and bridge are on the exact same road segment?
      if (closestRoadId === brClosestRoadId && closestSegmentIdx === brClosestSegmentIdx) {
        const directDist = Math.abs(tU - tBr) * segmentLen;
        if (directDist < finalDist) {
          finalDist = directDist;
          fromNode = "direct";
        }
      }

      if (finalDist !== Infinity) {
        minRoadDistanceToBridge = finalDist;
        bestBridgeProj = {
          roadId: brClosestRoadId,
          segmentIdx: brClosestSegmentIdx,
          point: brProjPoint,
          t: tBr,
          fromNode,
          directDist: closestRoadId === brClosestRoadId && closestSegmentIdx === brClosestSegmentIdx ? Math.abs(tU - tBr) * segmentLen : undefined,
          bridgeDistanceToRoad: brMinRoadDist
        };
      } else {
        // Fallback: If disconnected, calculate road-to-road straight distance between mapped projections
        minRoadDistanceToBridge = haversineDistance(closestProjPoint, brProjPoint);
        bestBridgeProj = {
          roadId: brClosestRoadId,
          segmentIdx: brClosestSegmentIdx,
          point: brProjPoint,
          t: tBr,
          fromNode: "direct",
          bridgeDistanceToRoad: brMinRoadDist
        };
      }
    } else {
      // Fallback: direct geographic distance if projection fails
      minRoadDistanceToBridge = haversineDistance(closestProjPoint, { lng: closestBridge.lng, lat: closestBridge.lat });
      bestBridgeProj = {
        roadId: 0,
        segmentIdx: 0,
        point: { lng: closestBridge.lng, lat: closestBridge.lat },
        t: 0,
        fromNode: "direct",
        bridgeDistanceToRoad: 0
      };
    }
  }

  // Reconstruct path polyline along the road representing the route
  const pathCoords: LatLng[] = [];

  if (bestBridgeProj && closestBridge) {
    const { roadId: brRoadId, segmentIdx: brSegIdx, point: brProjPoint, t: tBr, fromNode } = bestBridgeProj;
    
    // Add User projection start
    pathCoords.push(closestProjPoint);

    if (fromNode === "direct") {
      // Just trace straight on this single road segment!
      // To preserve details of the road curvature if any exist:
      pathCoords.push(brProjPoint);
    } else {
      // Find connecting node path in snapped graph
      // If fromNode === "C": our target in graph is nodeC
      // If fromNode === "D": our target in graph is nodeD
      const brNodeIds = mapData.graph.lineToNodeMap[brRoadId];
      const targetNodeInGraph = fromNode === "C" ? brNodeIds[brSegIdx] : brNodeIds[brSegIdx + 1];

      // Backtrack in the graph from targetNodeInGraph to either nodeA or nodeB
      const graphNodePath: number[] = [];
      let currNodeId: number = targetNodeInGraph;

      while (currNodeId !== undefined && prev[currNodeId] !== undefined) {
        graphNodePath.push(currNodeId);
        const edge = prev[currNodeId];
        if (!edge) break;
        currNodeId = edge.from;
      }
      
      // If we backtracked to nodeA or nodeB, let's append the start node to the path
      if (currNodeId !== undefined) {
        graphNodePath.push(currNodeId);
      }

      // Reverse path so it goes from start nodes (nodeA/nodeB) to targetNode (nodeC/nodeD)
      graphNodePath.reverse();

      // Now expand the graph node path to actual coordinates!
      for (let i = 0; i < graphNodePath.length - 1; i++) {
        const u = graphNodePath[i];
        const v = graphNodePath[i+1];
        
        // Find which road segment connects u and v
        const adjEdges = mapData.graph.adj[u.toString()] || [];
        const edge = adjEdges.find(e => e.to === v);
        
        if (edge) {
          const jointRoad = mapData.roads[edge.roadId];
          const jointSegIdx = edge.segmentIdx;
          
          // Let's copy coordinates of this segment
          const segCoords = jointRoad.coords;
          
          // Check orientation: does u match coords[jointSegIdx]?
          const distSTtoU = haversineDistance(segCoords[jointSegIdx], mapData.graph.nodes[u]);
          const distSTtoV = haversineDistance(segCoords[jointSegIdx], mapData.graph.nodes[v]);
          
          const coordsToAdd: LatLng[] = [];
          if (distSTtoU < distSTtoV) {
            // normal order
            coordsToAdd.push(segCoords[jointSegIdx], segCoords[jointSegIdx + 1]);
          } else {
            // reverse order
            coordsToAdd.push(segCoords[jointSegIdx + 1], segCoords[jointSegIdx]);
          }
          
          coordsToAdd.forEach(coord => {
            if (pathCoords.length === 0 || 
                haversineDistance(pathCoords[pathCoords.length - 1], coord) > 0.0001) {
              pathCoords.push(coord);
            }
          });
        }
      }

      // Finally append bridge projection point
      if (haversineDistance(pathCoords[pathCoords.length - 1], brProjPoint) > 0.0001) {
        pathCoords.push(brProjPoint);
      }
    }
  }

  return {
    queryPoint: U,
    roadProjPoint: closestProjPoint,
    roadDistanceToUser: minRoadDistance,
    isStrictlyInside,
    zone: matchedZone ? {
      id: matchedZone.id,
      rodovia: matchedZone.rodovia,
      km: matchedZone.km,
      superficie: matchedZone.superficie,
      tipo_trx: matchedZone.tipo_trx,
      cod_snv: matchedZone.cod_snv,
      administra: matchedZone.administra,
      municipio: matchedZone.municipio,
      n_oac: matchedZone.n_oac,
      n_conexoes: matchedZone.n_conexoes,
      fd: formatFaixaDominio(matchedZone.fd),
      outerBoundary: matchedZone.outerBoundary
    } : null,
    closestBridge: closestBridge ? {
      id: closestBridge.id,
      name: closestBridge.name,
      id_n_s_oae: closestBridge.id_n_s_oae,
      trecho: closestBridge.trecho,
      lng: closestBridge.lng,
      lat: closestBridge.lat,
      roadDistanceKm: minRoadDistanceToBridge,
      bridgeDistanceToRoad: bestBridgeProj ? (bestBridgeProj.bridgeDistanceToRoad || 0) : 0
    } : null,
    pathCoords
  };
}

// 1. Individual Query Endpoint
app.get("/api/query", (req, res) => {
  const lngStr = req.query.lng;
  const latStr = req.query.lat;

  if (!lngStr || !latStr) {
    return res.status(400).json({ error: "Parâmetros 'lng' e 'lat' são obrigatórios." });
  }

  const lng = parseFloat(lngStr.toString());
  const lat = parseFloat(latStr.toString());

  if (isNaN(lng) || isNaN(lat)) {
    return res.status(400).json({ error: "Coordenadas numéricas 'lng' e 'lat' inválidas." });
  }

  try {
    const result = performSpatialQuery(lng, lat);
    res.json(result);
  } catch (err: any) {
    console.error("Query Handler Error:", err);
    res.status(500).json({ error: err.message || "Erro interno ao processar a consulta espacial." });
  }
});

// 2. Batch Query Endpoint
app.post("/api/batch", (req, res) => {
  const { points } = req.body;
  
  if (!points || !Array.isArray(points)) {
    return res.status(400).json({ error: "O corpo da requisição deve ser um objeto contendo uma lista de pontos { points: [...] }." });
  }

  console.log(`Processing batch query for ${points.length} points...`);
  
  try {
    const results = points.map((p: any, idx: number) => {
      const lng = parseFloat(p.lng);
      const lat = parseFloat(p.lat);
      const originalInput = p.originalInput || "";
      
      if (isNaN(lng) || isNaN(lat)) {
        return {
          id: idx,
          success: false,
          originalInput,
          error: "Coordenadas inválidas."
        };
      }
      
      try {
        const queryRes = performSpatialQuery(lng, lat);
        return {
          id: p.id !== undefined ? p.id : idx,
          success: true,
          originalInput,
          queryPoint: queryRes.queryPoint,
          isStrictlyInside: queryRes.isStrictlyInside,
          zone: queryRes.zone,
          closestBridge: queryRes.closestBridge,
          roadDistanceToUser: queryRes.roadDistanceToUser
        };
      } catch (err: any) {
        return {
          id: idx,
          success: false,
          originalInput,
          error: err.message || "Erro no processamento."
        };
      }
    });

    res.json({ results });
  } catch (err: any) {
    console.error("Batch query failure:", err);
    res.status(500).json({ error: err.message || "Falha na query em lote." });
  }
});

// Integration of Vite Dev Server / Static Middleware
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Express spatial server is running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
