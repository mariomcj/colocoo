import fs from "fs";
import { XMLParser } from "fast-xml-parser";

interface Point3D {
  lng: number;
  lat: number;
  alt: number;
}

interface BridgePoint {
  id: string;
  name: string;
  id_n_s_oae: string;
  trecho: string;
  lng: number;
  lat: number;
  fields: Record<string, string>;
}

interface RoadLine {
  id: number;
  codigo_snv: string;
  codigo_br: string;
  superficie: string;
  administra: string;
  coords: { lng: number; lat: number }[];
}

interface PolygonZone {
  id: number;
  rodovia: string;
  km: string;
  superficie: string;
  tipo_trx: string;
  cod_snv: string;
  administra: string;
  municipio: string;
  n_oac: string;
  n_conexoes: string;
  fd: string;
  outerBoundary: { lng: number; lat: number }[];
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
  console.log("Reading src/map_data.kml...");
  if (!fs.existsSync("src/map_data.kml")) {
    console.error("KML file not found at src/map_data.kml. Make sure fetch has run successfully.");
    process.exit(1);
  }
  const kmlText = fs.readFileSync("src/map_data.kml", "utf-8");
  
  console.log("Parsing XML...");
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_"
  });
  const result = parser.parse(kmlText);
  const folders = result.kml?.Document?.Folder;
  const folderArray = Array.isArray(folders) ? folders : [folders];
  
  const extremosFolder = folderArray.find((f: any) => f.name === "extremos_oae") || folderArray.find((f: any) => f.name?.startsWith("extremos")) || folderArray[0];
  const eixoFolder = folderArray.find((f: any) => f.name === "eixo_vgeo") || folderArray.find((f: any) => f.name?.includes("eixo")) || folderArray[1];
  const poligonosFolder = folderArray.find((f: any) => f.name === "poligonos_mun_conex") || folderArray.find((f: any) => f.name?.includes("poligon")) || folderArray[2];

  // 1. Parse Bridge Points (extremos_oae)
  console.log(`Compiling extremos_oae from folder: "${extremosFolder.name}"...`);
  const bridges: BridgePoint[] = [];
  const oaePlacemarks = Array.isArray(extremosFolder.Placemark) ? extremosFolder.Placemark : [extremosFolder.Placemark];
  oaePlacemarks.forEach((pm: any, idx: number) => {
    const coords = parseCoordinates(pm.Point?.coordinates)[0] || { lng: 0, lat: 0, alt: 0 };
    const dataArr = pm.ExtendedData?.Data || [];
    const fields: Record<string, string> = {};
    (Array.isArray(dataArr) ? dataArr : [dataArr]).forEach((d: any) => {
      fields[d["@_name"]] = d.value?.toString().trim() || "";
    });
    
    // Prioritize Y (lat) and X (lng) fields if available and correct (non-zero)
    let lat = coords.lat;
    let lng = coords.lng;
    const fieldsY = fields["Y"] || fields["y"];
    const fieldsX = fields["X"] || fields["x"];
    if (fieldsY && fieldsX) {
      const parsedLat = parseFloat(fieldsY);
      const parsedLng = parseFloat(fieldsX);
      if (!isNaN(parsedLat) && !isNaN(parsedLng) && parsedLat !== 0 && parsedLng !== 0) {
        lat = parsedLat;
        lng = parsedLng;
      }
    }
    
    bridges.push({
      id: fields["ID"] || idx.toString(),
      name: pm.name || fields["ID_N_S_OAE"] || `Ponte ${fields["ID"] || idx}`,
      id_n_s_oae: fields["ID_N_S_OAE"] || "",
      trecho: fields["TRECHO"] || "",
      lng,
      lat,
      fields
    });
  });

  // 2. Parse Road Lines (eixo_vgeo)
  console.log("Compiling eixo_vgeo...");
  const roads: RoadLine[] = [];
  const eixoPlacemarks = Array.isArray(eixoFolder.Placemark) ? eixoFolder.Placemark : [eixoFolder.Placemark];
  eixoPlacemarks.forEach((pm: any, idx: number) => {
    const coords = parseCoordinates(pm.LineString?.coordinates).map(c => ({ lng: c.lng, lat: c.lat }));
    const dataArr = pm.ExtendedData?.Data || [];
    const fields: Record<string, string> = {};
    (Array.isArray(dataArr) ? dataArr : [dataArr]).forEach((d: any) => {
      fields[d["@_name"]] = d.value?.toString().trim() || "";
    });

    roads.push({
      id: idx,
      codigo_snv: fields["Codigo_SNV"] || "",
      codigo_br: fields["Codigo_BR"] || "",
      superficie: fields["Superficie"] || "",
      administra: fields["Administra"] || "",
      coords
    });
  });

  // 3. Parse Polygons (poligonos_mun_conex)
  console.log("Compiling poligonos_mun_conex...");
  const zones: PolygonZone[] = [];
  const polyPlacemarks = Array.isArray(poligonosFolder.Placemark) ? poligonosFolder.Placemark : [poligonosFolder.Placemark];
  polyPlacemarks.forEach((pm: any, idx: number) => {
    // Check Outer Boundary coordinates
    const outerBoundaryCoordsStr = pm.Polygon?.outerBoundaryIs?.LinearRing?.coordinates;
    const outerBoundary = parseCoordinates(outerBoundaryCoordsStr).map(c => ({ lng: c.lng, lat: c.lat }));
    
    const dataArr = pm.ExtendedData?.Data || [];
    const fields: Record<string, string> = {};
    (Array.isArray(dataArr) ? dataArr : [dataArr]).forEach((d: any) => {
      fields[d["@_name"]] = d.value?.toString().trim() || "";
    });

    zones.push({
      id: idx,
      rodovia: fields["RODOVIA"] || "",
      km: fields["KM"] || "",
      superficie: fields["SUPERFICIE"] || "",
      tipo_trx: fields["TIPO_TRX"] || "",
      cod_snv: fields["COD_SNV"] || "",
      administra: fields["ADMINISTRA"] || "",
      municipio: fields["MUNICIPIO"] || "",
      n_oac: fields["N_OAC"] || "",
      n_conexoes: fields["N_CONEXOES"] || "",
      fd: fields["FD"] || fields["fd"] || "",
      outerBoundary
    });
  });

  console.log("Drafting snapped road network graph vertices...");
  // Create unique snapped nodes from roads to form a connected graph
  const epsilon = 0.002; // 2m (to avoid collapsing intermediate road vertices)
  const allNodes: { lng: number; lat: number }[] = [];
  const lineToNodeMap: number[][] = [];

  function getDistance(p1: { lng: number; lat: number }, p2: { lng: number; lat: number }): number {
    const R = 6371;
    const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
    const dLng = ((p2.lng - p1.lng) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos((p1.lat * Math.PI) / 180) * Math.cos((p2.lat * Math.PI) / 180) *
              Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  roads.forEach((road) => {
    const nodeIds: number[] = [];
    road.coords.forEach((c) => {
      let found = -1;
      for (let i = 0; i < allNodes.length; i++) {
        // Quick bounding box filter for blazing-fast execution
        if (Math.abs(c.lng - allNodes[i].lng) < 0.0001 && Math.abs(c.lat - allNodes[i].lat) < 0.0001) {
          if (getDistance(c, allNodes[i]) < epsilon) {
            found = i;
            break;
          }
        }
      }
      if (found === -1) {
        const id = allNodes.length;
        allNodes.push({ lng: c.lng, lat: c.lat });
        nodeIds.push(id);
      } else {
        nodeIds.push(found);
      }
    });
    lineToNodeMap.push(nodeIds);
  });

  console.log(`Unique graph nodes: ${allNodes.length}`);

  // Build Adjacency List
  const graph: Record<number, { to: number; weight: number; roadId: number; segmentIdx: number }[]> = {};
  for (let i = 0; i < allNodes.length; i++) {
    graph[i] = [];
  }

  roads.forEach((road, rId) => {
    const nodeIds = lineToNodeMap[rId];
    for (let k = 0; k < nodeIds.length - 1; k++) {
      const u = nodeIds[k];
      const v = nodeIds[k+1];
      const dist = getDistance(road.coords[k], road.coords[k+1]);
      if (u !== v) {
        if (!graph[u].some(e => e.to === v)) {
          graph[u].push({ to: v, weight: dist, roadId: rId, segmentIdx: k });
        }
        if (!graph[v].some(e => e.to === u)) {
          graph[v].push({ to: u, weight: dist, roadId: rId, segmentIdx: k });
        }
      }
    }
  });

  const finalData = {
    bridges,
    roads,
    zones,
    graph: {
      nodes: allNodes,
      adj: graph,
      lineToNodeMap
    }
  };

  console.log("Writing output to src/map_data.json...");
  fs.writeFileSync("src/map_data.json", JSON.stringify(finalData, null, 2));
  console.log(`Conversion completed! JSON file size is ${(fs.statSync("src/map_data.json").size / (1024 * 1024)).toFixed(2)} MB.`);
}

run();
