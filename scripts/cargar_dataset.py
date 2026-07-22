"""
cargar_dataset.py
-----------------
Carga el dataset "Healthcare Dataset" (Kaggle, prasad22) dentro de la
coleccion 'admisiones' de Cloud Firestore usando el Firebase Admin SDK.

Uso:
    export GOOGLE_APPLICATION_CREDENTIALS="./serviceAccountKey.json"
    python cargar_dataset.py --csv healthcare_dataset.csv

Requisitos:
    pip install firebase-admin pandas
"""

import argparse
import hashlib
import re
import unicodedata
from datetime import datetime

import firebase_admin
import pandas as pd
from firebase_admin import credentials, firestore

COLECCION = "admisiones"
TAM_LOTE = 500  # limite maximo de operaciones por WriteBatch en Firestore


def normalizar(texto: str) -> str:
    """Minusculas, sin tildes y sin espacios extra: campo auxiliar de busqueda."""
    if texto is None:
        return ""
    texto = str(texto).strip().lower()
    texto = unicodedata.normalize("NFD", texto)
    texto = "".join(c for c in texto if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", texto)


def generar_id(fila: pd.Series, indice: int) -> str:
    """ID determinista y unico por admision: ADM-<hash8>-<consecutivo>."""
    semilla = f"{fila['Name']}|{fila['Date of Admission']}|{fila['Hospital']}|{indice}"
    corto = hashlib.sha1(semilla.encode("utf-8")).hexdigest()[:8].upper()
    return f"ADM-{corto}-{indice:05d}"


def a_fecha(valor):
    """Convierte 'YYYY-MM-DD' a datetime; None si el valor es invalido."""
    try:
        return datetime.strptime(str(valor).strip()[:10], "%Y-%m-%d")
    except (ValueError, TypeError):
        return None


def construir_documento(fila: pd.Series, doc_id: str) -> dict:
    """Mapea una fila del CSV al esquema del documento en Firestore."""
    fecha_admision = a_fecha(fila["Date of Admission"])
    fecha_alta = a_fecha(fila["Discharge Date"])

    dias = None
    if fecha_admision and fecha_alta:
        dias = (fecha_alta - fecha_admision).days

    return {
        "admision_id": doc_id,
        "paciente": str(fila["Name"]).strip().title(),
        "paciente_norm": normalizar(fila["Name"]),
        "edad": int(fila["Age"]),
        "genero": str(fila["Gender"]).strip(),
        "tipo_sangre": str(fila["Blood Type"]).strip(),
        "condicion_medica": str(fila["Medical Condition"]).strip(),
        "condicion_norm": normalizar(fila["Medical Condition"]),
        "fecha_admision": fecha_admision,
        "fecha_alta": fecha_alta,
        "dias_estancia": dias,
        "medico": str(fila["Doctor"]).strip(),
        "hospital": str(fila["Hospital"]).strip(),
        "hospital_norm": normalizar(fila["Hospital"]),
        "aseguradora": str(fila["Insurance Provider"]).strip(),
        "monto_facturado": round(float(fila["Billing Amount"]), 2),
        "numero_habitacion": int(fila["Room Number"]),
        "tipo_admision": str(fila["Admission Type"]).strip(),
        "medicamento": str(fila["Medication"]).strip(),
        "resultado_prueba": str(fila["Test Results"]).strip(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Carga masiva a Cloud Firestore")
    parser.add_argument("--csv", default="healthcare_dataset.csv")
    parser.add_argument("--limite", type=int, default=0,
                        help="0 = cargar todo el dataset")
    args = parser.parse_args()

    # 1. Autenticacion con la cuenta de servicio del proyecto Firebase
    cred = credentials.ApplicationDefault()
    firebase_admin.initialize_app(cred)
    db = firestore.client()

    # 2. Lectura y limpieza del CSV descargado de Kaggle
    df = pd.read_csv(args.csv)
    df = df.dropna(subset=["Name", "Date of Admission", "Hospital"])
    if args.limite:
        df = df.head(args.limite)
    print(f"Registros a cargar: {len(df)}")

    # 3. Escritura por lotes (500 documentos por WriteBatch)
    lote = db.batch()
    escritos = 0

    for indice, fila in df.reset_index(drop=True).iterrows():
        doc_id = generar_id(fila, indice)
        ref = db.collection(COLECCION).document(doc_id)
        lote.set(ref, construir_documento(fila, doc_id))
        escritos += 1

        if escritos % TAM_LOTE == 0:
            lote.commit()
            lote = db.batch()
            print(f"  -> {escritos} documentos confirmados")

    if escritos % TAM_LOTE != 0:
        lote.commit()

    # 4. Documento de metadatos para mostrar el total en la interfaz
    db.collection("metadatos").document("resumen").set({
        "total_admisiones": escritos,
        "fuente": "Kaggle - prasad22/healthcare-dataset",
        "actualizado": firestore.SERVER_TIMESTAMP,
    })

    print(f"Carga finalizada. Total de documentos: {escritos}")


if __name__ == "__main__":
    main()
