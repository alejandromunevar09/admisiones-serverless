/**
 * index.js — Funciones serverless (Cloud Functions for Firebase, 2ª generación)
 * Módulo: Contenerización de Aplicaciones de Software — Unidad 4
 *
 * Cada función es una unidad de despliegue independiente, activada por un
 * evento HTTP y escalada automáticamente por la plataforma (patrón serverless).
 */

const { onRequest } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions/v2");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

// Región cercana y control de costos: máximo 10 instancias concurrentes.
setGlobalOptions({ region: "us-central1", maxInstances: 10 });

const COLECCION = "admisiones";

/** Serializa un documento de Firestore a JSON plano. */
function aJson(doc) {
  const d = doc.data();
  return {
    ...d,
    fecha_admision: d.fecha_admision ? d.fecha_admision.toDate().toISOString().slice(0, 10) : null,
    fecha_alta: d.fecha_alta ? d.fecha_alta.toDate().toISOString().slice(0, 10) : null,
  };
}

/** Normaliza el texto de búsqueda igual que el script de carga. */
function normalizar(texto) {
  return (texto || "")
    .toString()
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

/* ------------------------------------------------------------------ */
/* FUNCIÓN 1: listarAdmisiones                                         */
/* Listado paginado por cursor. Devuelve 20 registros por página.      */
/* ------------------------------------------------------------------ */
exports.listarAdmisiones = onRequest({ cors: true }, async (req, res) => {
  try {
    const limite = Math.min(parseInt(req.query.limite, 10) || 20, 100);
    const cursor = req.query.cursor;

    let consulta = db.collection(COLECCION).orderBy("admision_id").limit(limite);
    if (cursor) consulta = consulta.startAfter(cursor);

    const snap = await consulta.get();
    const datos = snap.docs.map(aJson);

    res.status(200).json({
      total_pagina: datos.length,
      siguiente_cursor: datos.length ? datos[datos.length - 1].admision_id : null,
      datos,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ------------------------------------------------------------------ */
/* FUNCIÓN 2: obtenerAdmision                                          */
/* Búsqueda por identificador principal (ID del documento).            */
/* ------------------------------------------------------------------ */
exports.obtenerAdmision = onRequest({ cors: true }, async (req, res) => {
  try {
    const id = (req.query.id || "").trim().toUpperCase();
    if (!id) return res.status(400).json({ error: "Parámetro 'id' requerido" });

    const doc = await db.collection(COLECCION).doc(id).get();
    if (!doc.exists) return res.status(404).json({ error: "Admisión no encontrada" });

    res.status(200).json(aJson(doc));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ------------------------------------------------------------------ */
/* FUNCIÓN 3: buscarAdmisiones                                         */
/* Búsqueda por columna secundaria: nombre del paciente (prefijo),     */
/* con filtros opcionales por condición médica y hospital.             */
/* ------------------------------------------------------------------ */
exports.buscarAdmisiones = onRequest({ cors: true }, async (req, res) => {
  try {
    const paciente = normalizar(req.query.paciente);
    const condicion = normalizar(req.query.condicion);
    const hospital = normalizar(req.query.hospital);
    const limite = Math.min(parseInt(req.query.limite, 10) || 25, 100);

    let consulta = db.collection(COLECCION);

    if (condicion) consulta = consulta.where("condicion_norm", "==", condicion);
    if (hospital) consulta = consulta.where("hospital_norm", "==", hospital);

    if (paciente) {
      // Búsqueda por prefijo mediante rango lexicográfico.
      consulta = consulta
        .where("paciente_norm", ">=", paciente)
        .where("paciente_norm", "<=", paciente + "\uf8ff")
        .orderBy("paciente_norm");
    } else {
      consulta = consulta.orderBy("admision_id");
    }

    const snap = await consulta.limit(limite).get();
    res.status(200).json({ total: snap.size, datos: snap.docs.map(aJson) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ------------------------------------------------------------------ */
/* FUNCIÓN 4: estadisticas                                             */
/* Agregaciones del lado del servidor para las gráficas del tablero.   */
/* ------------------------------------------------------------------ */
exports.estadisticas = onRequest({ cors: true }, async (req, res) => {
  try {
    const total = await db.collection(COLECCION).count().get();

    const condiciones = [
      "Diabetes", "Hypertension", "Obesity", "Cancer", "Asthma", "Arthritis",
    ];

    const conteos = await Promise.all(
      condiciones.map(async (c) => {
        const agg = await db
          .collection(COLECCION)
          .where("condicion_norm", "==", normalizar(c))
          .count()
          .get();
        return { condicion: c, total: agg.data().count };
      })
    );

    res.status(200).json({
      total_admisiones: total.data().count,
      por_condicion: conteos.sort((a, b) => b.total - a.total),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
