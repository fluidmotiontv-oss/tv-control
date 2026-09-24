import express from 'express';
import { GoogleGenAI } from "@google/genai";
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import admin from 'firebase-admin';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import firebaseConfig from './firebase-applet-config.json';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Firebase Admin
admin.initializeApp({
  projectId: firebaseConfig.projectId,
});

const db = getFirestore();
if (firebaseConfig.firestoreDatabaseId) {
  // Use the specific database ID if provided
  db.settings({ databaseId: firebaseConfig.firestoreDatabaseId });
}

const app = express();
app.use(express.json());

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY!,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

// Bank Ingestion Endpoint
app.post('/api/bank/ingest', async (req, res) => {
  try {
    const { fileName, filePath, fileSize, ownerId, metadata } = req.body;
    
    if (!fileName || !filePath || !ownerId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const id = Buffer.from(`${ownerId}-${filePath}`).toString('base64').replace(/[/+=]/g, '_');
    
    await db.collection('bank_assets').doc(id).set({
      id,
      fileName,
      filePath,
      fileSize: fileSize || 0,
      ownerId,
      metadata: metadata || {},
      scrapedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    res.json({ success: true, id });
  } catch (error: any) {
    console.error('Bank Ingest Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Gemini Orchestration Endpoint
app.post('/api/gemini/orchestrate', async (req, res) => {
  try {
    const { prompt, context } = req.body;
    
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: [
        { role: "user", parts: [{ text: `You are the FluidmotionTV Master Orchestrator. 
        Analyze this pipeline request and return an execution plan.
        Context: ${JSON.stringify(context)}
        User Request: ${prompt}` }] }
      ],
      config: {
        responseMimeType: "application/json",
      }
    });

    res.json({ result: response.text });
  } catch (error: any) {
    console.error('Gemini Orchestration Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Asset Metadata Generation (Creative)
app.post('/api/gemini/asset-architect', async (req, res) => {
  try {
    const { projectName, assetType } = req.body;
    
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: [
        { role: "user", parts: [{ text: `Design a detailed manifest for a ${assetType} in the project "${projectName}". 
        Include visual descriptors, motion vectors, and color palettes.` }] }
      ],
      config: {
        responseMimeType: "application/json",
      }
    });

    res.json({ manifest: response.text });
  } catch (error: any) {
    console.error('Asset Architect Error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Serve static assets from public folder
app.use(express.static(path.join(__dirname, '../dist')));

// SPA Fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../dist/index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`FluidmotionTV Server running on port ${PORT}`);
});
