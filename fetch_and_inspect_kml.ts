import fs from "fs";
import { XMLParser } from "fast-xml-parser";

const KML_URL = "https://www.google.com/maps/d/u/0/kml?forcekml=1&mid=1dMFl2J4OgFayf_h0SelrmjDJ5PUyYvs";

async function run() {
  console.log("Fetching KML from URL...");
  try {
    const res = await fetch(KML_URL);
    if (!res.ok) {
      throw new Error(`Failed to fetch KML: status ${res.status}`);
    }
    const kmlText = await res.text();
    console.log(`Fetched ${kmlText.length} bytes of KML content.`);
    fs.writeFileSync("src/map_data.kml", kmlText);
    console.log("Saved KML to src/map_data.kml");

    // Let's parse with fast-xml-parser
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_"
    });
    const result = parser.parse(kmlText);
    
    // Inspect structure
    const folders = result.kml?.Document?.Folder;
    if (!folders) {
      console.log("No Folders found in Document.");
      // Maybe Folder is a single object
      if (result.kml?.Document?.Placemark) {
        console.log(`Found direct Placemarks inside Document: ${Array.isArray(result.kml.Document.Placemark) ? result.kml.Document.Placemark.length : 1}`);
      } else {
        console.log("Reviewing root keys:", Object.keys(result.kml || {}));
        if (result.kml?.Document) {
          console.log("Reviewing Document keys:", Object.keys(result.kml.Document));
        }
      }
      return;
    }

    const folderArray = Array.isArray(folders) ? folders : [folders];
    console.log(`Found ${folderArray.length} folders:`);
    folderArray.forEach((folder, i) => {
      const placemarks = folder.Placemark ? (Array.isArray(folder.Placemark) ? folder.Placemark : [folder.Placemark]) : [];
      console.log(`Folder [${i}]: "${folder.name}" has ${placemarks.length} Placemarks.`);
      if (placemarks.length > 0) {
        const sample = placemarks[0];
        console.log(`   Sample Placemark Keys:`, Object.keys(sample));
        console.log(`   Sample Placemark Name:`, sample.name);
        if (sample.ExtendedData) {
          console.log(`   Sample ExtendedData Keys:`, Object.keys(sample.ExtendedData));
          if (sample.ExtendedData.Data) {
            const dataArr = Array.isArray(sample.ExtendedData.Data) ? sample.ExtendedData.Data : [sample.ExtendedData.Data];
            console.log(`   Sample ExtendedData list of fields:`, dataArr.map((d: any) => `${d["@_name"]}: ${d.value}`));
          }
        }
        // Geometries
        if (sample.Point) console.log(`   Has Point geometry`);
        if (sample.LineString) console.log(`   Has LineString geometry`);
        if (sample.Polygon) console.log(`   Has Polygon geometry`);
      }
    });

  } catch (err: any) {
    console.error("Error occurred:", err.message);
  }
}

run();
