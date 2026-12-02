from fastapi import FastAPI, HTTPException, Body, Header
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional
import pandas as pd
import numpy as np
import joblib
import json
from pathlib import Path
from contextlib import asynccontextmanager

try:
    from backend.database import (
        init_db,
        save_prediction,
        get_history,
        get_prediction_by_id,
        update_prediction,
        delete_prediction,
        clear_history,
        is_db_configured,
        register_user,
        login_user,
        get_user_by_token,
        logout_token,
    )
except ImportError:
    from database import (
        init_db,
        save_prediction,
        get_history,
        get_prediction_by_id,
        update_prediction,
        delete_prediction,
        clear_history,
        is_db_configured,
        register_user,
        login_user,
        get_user_by_token,
        logout_token,
    )

# Directory paths
BASE_DIR = Path(__file__).resolve().parent.parent
MODEL_PATH = BASE_DIR / "models" / "model.pkl"
CROPS_JSON_PATH = Path(__file__).resolve().parent / "crops.json"
FRONTEND_DIR = BASE_DIR / "frontend"
DATA_PATH = BASE_DIR / "data" / "processed" / "cleaned_data.csv"

# Global variables for model and features
model = None
features = []
crop_names = []
analytics_cache = None


def load_ml_model():
    """Load the trained machine learning pipeline and feature list."""
    global model, features, crop_names

    if not MODEL_PATH.exists():
        raise FileNotFoundError(f"Trained model not found at: {MODEL_PATH}")

    saved_data = joblib.load(MODEL_PATH)
    model = saved_data["model"]
    features = saved_data["features"]

    # Compatibility shim if model was pickled with an older scikit-learn SimpleImputer
    try:
        preprocessor = model.named_steps.get("preprocessor")
        if preprocessor is not None:
            for _, transformer, _ in getattr(preprocessor, "transformers_", []):
                if hasattr(transformer, "named_steps"):
                    imputer = transformer.named_steps.get("imputer")
                    if imputer is not None and not hasattr(imputer, "_fill_dtype"):
                        if hasattr(imputer, "statistics_"):
                            imputer._fill_dtype = imputer.statistics_.dtype
    except Exception:
        pass

    # Extract crop names from the fitted preprocessor encoder
    try:
        crop_encoder = (
            model.named_steps["preprocessor"]
            .named_transformers_["cat"]
            .named_steps["encoder"]
        )
        crop_names = crop_encoder.categories_[0].tolist()
    except Exception:
        # Fallback to crops.json if available
        if CROPS_JSON_PATH.exists():
            with open(CROPS_JSON_PATH, "r", encoding="utf-8") as f:
                crop_names = json.load(f)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup and shutdown lifecycle handler."""
    init_db()
    load_ml_model()
    yield


# Create FastAPI application
app = FastAPI(
    title="Agricultural Yield Prediction API",
    description="Predict agricultural crop yield using Machine Learning.",
    version="1.0",
    lifespan=lifespan
)

# Enable CORS for frontend clients
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Input data format with realistic default values
class CropData(BaseModel):
    crop: str = Field(default="Rice", example="Rice", description="Crop name, e.g. Rice, Wheat, Maize (corn)")
    year: int = Field(default=2014, example=2014, description="Harvest target year")
    crop_area_harvested: float = Field(default=44515890.0, example=44515890.0, description="Harvested land area in hectares")

    fertilizer__nutrient_nitrogen_n_total__agricultural_use: float = 16949600.0
    fertilizer__nutrient_nitrogen_n_total__export_quantity: float = 23776.0
    fertilizer__nutrient_nitrogen_n_total__import_quantity: float = 4180999.0
    fertilizer__nutrient_nitrogen_n_total__production: float = 12433700.0
    fertilizer__nutrient_nitrogen_n_total__use_per_area_of_cropland: float = 100.02
    fertilizer__nutrient_nitrogen_n_total__use_per_capita: float = 12.92
    fertilizer__nutrient_nitrogen_n_total__use_per_value_of_agricultural_production: float = 43.79

    fertilizer__nutrient_phosphate_p2o5_total__agricultural_use: float = 6098900.0
    fertilizer__nutrient_phosphate_p2o5_total__export_quantity: float = 20552.0
    fertilizer__nutrient_phosphate_p2o5_total__import_quantity: float = 1953601.0
    fertilizer__nutrient_phosphate_p2o5_total__production: float = 4118900.0
    fertilizer__nutrient_phosphate_p2o5_total__use_per_area_of_cropland: float = 35.99
    fertilizer__nutrient_phosphate_p2o5_total__use_per_capita: float = 4.65
    fertilizer__nutrient_phosphate_p2o5_total__use_per_value_of_agricultural_production: float = 15.76

    fertilizer__nutrient_potash_k2o_total__agricultural_use: float = 2532900.0
    fertilizer__nutrient_potash_k2o_total__export_quantity: float = 21348.0
    fertilizer__nutrient_potash_k2o_total__import_quantity: float = 2510071.0
    fertilizer__nutrient_potash_k2o_total__use_per_area_of_cropland: float = 14.95
    fertilizer__nutrient_potash_k2o_total__use_per_capita: float = 1.93
    fertilizer__nutrient_potash_k2o_total__use_per_value_of_agricultural_production: float = 6.54

    land__agricultural_land__area: float = 179728.0
    land__agriculture__area: float = 179728.0
    land__agriculture_area_under_organic_agric__area: float = 720.0
    land__arable_land__area: float = 156422.978
    land__country_area__area: float = 328726.0
    land__cropland__area: float = 169463.0
    land__inland_waters__area: float = 31407.0
    land__permanent_crops__area: float = 13040.02
    land__permanent_meadows_and_pastures__area: float = 10265.0
    land__temporary_crops__area: float = 119387.92
    land__temporary_fallow__area: float = 24851.0
    land__temporary_meadows_and_pastures__area: float = 12184.06

    pesticide__pesticides_total__use_per_value_of_agricultural_production: float = 0.1

    model_config = {
        "json_schema_extra": {
            "example": {
                "crop": "Rice",
                "year": 2014,
                "crop_area_harvested": 44515890.0,
                "fertilizer__nutrient_nitrogen_n_total__agricultural_use": 16949600.0,
                "fertilizer__nutrient_phosphate_p2o5_total__agricultural_use": 6098900.0,
                "fertilizer__nutrient_potash_k2o_total__agricultural_use": 2532900.0,
                "land__agricultural_land__area": 179728.0,
                "land__cropland__area": 169463.0,
                "pesticide__pesticides_total__use_per_value_of_agricultural_production": 0.1
            }
        }
    }


# Ready-to-use sample presets for Swagger UI
SAMPLE_PRESETS = {
    "Rice (Sample Preset)": {
        "summary": "Rice (Pre-filled sample)",
        "description": "Ready-to-test real data for Rice",
        "value": {
            "crop": "Rice",
            "year": 2014,
            "crop_area_harvested": 44515890.0,
            "fertilizer__nutrient_nitrogen_n_total__agricultural_use": 16949600.0,
            "fertilizer__nutrient_phosphate_p2o5_total__agricultural_use": 6098900.0,
            "fertilizer__nutrient_potash_k2o_total__agricultural_use": 2532900.0,
            "land__agricultural_land__area": 179728.0,
            "land__cropland__area": 169463.0,
            "pesticide__pesticides_total__use_per_value_of_agricultural_production": 0.1
        }
    },
    "Wheat (Sample Preset)": {
        "summary": "Wheat (Pre-filled sample)",
        "description": "Ready-to-test real data for Wheat",
        "value": {
            "crop": "Wheat",
            "year": 2014,
            "crop_area_harvested": 30470000.0,
            "fertilizer__nutrient_nitrogen_n_total__agricultural_use": 16949600.0,
            "fertilizer__nutrient_phosphate_p2o5_total__agricultural_use": 6098900.0,
            "fertilizer__nutrient_potash_k2o_total__agricultural_use": 2532900.0,
            "land__agricultural_land__area": 179728.0,
            "land__cropland__area": 169463.0,
            "pesticide__pesticides_total__use_per_value_of_agricultural_production": 0.1
        }
    },
    "Maize (Sample Preset)": {
        "summary": "Maize (corn) (Pre-filled sample)",
        "description": "Ready-to-test real data for Maize (corn)",
        "value": {
            "crop": "Maize (corn)",
            "year": 2014,
            "crop_area_harvested": 9319980.0,
            "fertilizer__nutrient_nitrogen_n_total__agricultural_use": 16949600.0,
            "fertilizer__nutrient_phosphate_p2o5_total__agricultural_use": 6098900.0,
            "fertilizer__nutrient_potash_k2o_total__agricultural_use": 2532900.0,
            "land__agricultural_land__area": 179728.0,
            "land__cropland__area": 169463.0,
            "pesticide__pesticides_total__use_per_value_of_agricultural_production": 0.1
        }
    }
}


# Serve web interface directly at root "/"
@app.get("/", include_in_schema=False)
def serve_home():
    index_file = FRONTEND_DIR / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return {"message": "Agricultural Yield Prediction API is running!"}


@app.get("/style.css", include_in_schema=False)
def serve_css():
    return FileResponse(FRONTEND_DIR / "style.css", media_type="text/css")


@app.get("/script.js", include_in_schema=False)
def serve_js():
    return FileResponse(FRONTEND_DIR / "script.js", media_type="application/javascript")


@app.get("/hero-bg.jpg", include_in_schema=False)
def serve_hero_bg():
    return FileResponse(FRONTEND_DIR / "hero-bg.jpg", media_type="image/jpeg")


@app.get("/login-bg.jpg", include_in_schema=False)
def serve_login_bg():
    return FileResponse(FRONTEND_DIR / "login-bg.jpg", media_type="image/jpeg")


# Health Check endpoint
@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "model_loaded": model is not None,
        "database_configured": is_db_configured(),
        "features_count": len(features),
        "total_crops": len(crop_names)
    }


# API Status & Route Directory
@app.get("/api")
def api_info():
    return {
        "message": "Agricultural Yield Prediction API is running!",
        "endpoints": {
            "web_ui": "/",
            "health": "/health",
            "crops": "/crops",
            "predict": "/predict (POST - Create)",
            "history": "/history (GET - Read All, DELETE - Clear All)",
            "history_item": "/history/{record_id} (GET, PUT, DELETE)",
            "docs": "/docs",
            "redoc": "/redoc"
        }
    }


# Get available crop names
@app.get("/crops")
def get_crops():
    return {
        "total_crops": len(crop_names),
        "crops": crop_names
    }


def _run_prediction(data: CropData):
    """Validate input, run ML model prediction, and return (rounded_yield, total_tonnes, uncertainty)."""
    if model is None:
        raise HTTPException(status_code=500, detail="ML model is not loaded.")

    # Fallback to realistic Rice sample if Swagger default dummy values are sent
    if data.crop == "string" or not data.crop:
        data.crop = "Rice"
    if data.year <= 0:
        data.year = 2014
    if data.crop_area_harvested <= 0:
        data.crop_area_harvested = 44515890.0

    input_data = data.model_dump()
    input_df = pd.DataFrame([input_data])

    try:
        input_df = input_df[features]
    except KeyError as e:
        raise HTTPException(status_code=400, detail=f"Missing feature column: {e}")

    try:
        prediction = model.predict(input_df)
        predicted_yield = float(prediction[0])
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Model prediction failed: {str(e)}")

    # Compute 95% confidence interval & tree variance across RandomForest estimators
    std_err = 0.0
    try:
        preprocessor = model.named_steps.get("preprocessor")
        regressor = model.named_steps.get("regressor")
        if preprocessor is not None and regressor is not None and hasattr(regressor, "estimators_"):
            X_transformed = preprocessor.transform(input_df)
            tree_preds = np.array([tree.predict(X_transformed)[0] for tree in regressor.estimators_])
            std_err = float(np.std(tree_preds))
    except Exception:
        std_err = 0.0

    ci_margin = round(1.96 * std_err, 2)
    uncertainty = {
        "std_dev": round(std_err, 2),
        "margin_95": ci_margin,
        "lower_95": round(max(0.0, predicted_yield - ci_margin), 2),
        "upper_95": round(predicted_yield + ci_margin, 2)
    }

    rounded_yield = round(predicted_yield, 2)
    total_tonnes = round((predicted_yield * data.crop_area_harvested) / 1000.0, 2)
    return rounded_yield, total_tonnes, uncertainty


def _get_current_user(authorization: Optional[str]):
    """Extract authenticated farmer from Authorization: Bearer <token> header."""
    if not authorization or not authorization.startswith("Bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    try:
        return get_user_by_token(token)
    except Exception:
        return None


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120, example="Suresh Patel")
    identifier: str = Field(..., min_length=3, max_length=120, example="suresh@farm.in")
    password: str = Field(..., min_length=4, max_length=120, example="secret123")


class LoginRequest(BaseModel):
    identifier: str = Field(..., example="farmer@kisanyield.in")
    password: str = Field(..., example="farmer123")


@app.post("/auth/register")
def auth_register(payload: RegisterRequest):
    if not is_db_configured():
        raise HTTPException(status_code=503, detail="MySQL database is not configured.")
    try:
        return register_user(payload.name, payload.identifier, payload.password)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Registration failed: {str(e)}")


@app.post("/auth/login")
def auth_login(payload: LoginRequest):
    if not is_db_configured():
        raise HTTPException(status_code=503, detail="MySQL database is not configured.")
    res = login_user(payload.identifier, payload.password)
    if not res:
        raise HTTPException(status_code=401, detail="Invalid phone/email or password.")
    return res


@app.post("/auth/logout")
def auth_logout(authorization: Optional[str] = Header(default=None)):
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1].strip()
        logout_token(token)
    return {"message": "Logged out."}


@app.get("/auth/me")
def auth_me(authorization: Optional[str] = Header(default=None)):
    user = _get_current_user(authorization)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated.")
    return {"user": user}


# CREATE: Predict crop yield and store in MySQL
@app.post("/predict")
def predict(
    data: CropData = Body(
        ...,
        openapi_examples=SAMPLE_PRESETS
    ),
    authorization: Optional[str] = Header(default=None),
):
    rounded_yield, total_tonnes, uncertainty = _run_prediction(data)
    user = _get_current_user(authorization)
    user_id = user["id"] if user else None

    record_id = None
    try:
        record_id = save_prediction(
            crop=data.crop,
            year=data.year,
            area=data.crop_area_harvested,
            predicted_yield=rounded_yield,
            total_tonnes=total_tonnes,
            user_id=user_id,
        )
    except Exception as e:
        print(f"Warning: Could not save prediction to MySQL: {e}")

    return {
        "id": record_id,
        "crop": data.crop,
        "year": data.year,
        "crop_area_harvested": data.crop_area_harvested,
        "predicted_yield": rounded_yield,
        "yield_unit": "kg/ha",
        "estimated_total_production_tonnes": total_tonnes,
        "uncertainty": uncertainty
    }


# SIMULATE: What-If sensitivity prediction without saving to database
@app.post("/simulate")
def simulate(data: CropData):
    rounded_yield, total_tonnes, uncertainty = _run_prediction(data)
    return {
        "crop": data.crop,
        "year": data.year,
        "crop_area_harvested": data.crop_area_harvested,
        "predicted_yield": rounded_yield,
        "yield_unit": "kg/ha",
        "estimated_total_production_tonnes": total_tonnes,
        "uncertainty": uncertainty
    }


# READ (All): Retrieve stored prediction history from MySQL
@app.get("/history")
def history(limit: int = 50, authorization: Optional[str] = Header(default=None)):
    try:
        user = _get_current_user(authorization)
        user_id = user["id"] if user else None
        records = get_history(limit=limit, user_id=user_id)
        return {
            "total": len(records),
            "history": records
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch history: {str(e)}")


# READ (Single): Retrieve one prediction record by ID
@app.get("/history/{record_id}")
def get_single_prediction(record_id: int):
    try:
        record = get_prediction_by_id(record_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch record: {str(e)}")

    if record is None:
        raise HTTPException(status_code=404, detail=f"Prediction record {record_id} not found.")
    return record


# UPDATE: Update a prediction record by ID and recalculate yield
@app.put("/history/{record_id}")
def update_history_record(
    record_id: int,
    data: CropData = Body(
        ...,
        openapi_examples=SAMPLE_PRESETS
    ),
    authorization: Optional[str] = Header(default=None),
):
    rounded_yield, total_tonnes, _ = _run_prediction(data)
    user = _get_current_user(authorization)
    user_id = user["id"] if user else None

    try:
        updated = update_prediction(
            record_id=record_id,
            crop=data.crop,
            year=data.year,
            area=data.crop_area_harvested,
            predicted_yield=rounded_yield,
            total_tonnes=total_tonnes,
            user_id=user_id,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to update record: {str(e)}")

    if updated is None:
        raise HTTPException(status_code=404, detail=f"Prediction record {record_id} not found.")
    return updated


# DELETE (Single): Delete one prediction record by ID
@app.delete("/history/{record_id}")
def delete_history_record(record_id: int, authorization: Optional[str] = Header(default=None)):
    user = _get_current_user(authorization)
    user_id = user["id"] if user else None
    try:
        deleted = delete_prediction(record_id, user_id=user_id)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete record: {str(e)}")

    if not deleted:
        raise HTTPException(status_code=404, detail=f"Prediction record {record_id} not found.")
    return {"message": f"Prediction record {record_id} deleted.", "id": record_id}


# DELETE (All): Clear all prediction history
@app.delete("/history")
def delete_all_history(authorization: Optional[str] = Header(default=None)):
    user = _get_current_user(authorization)
    user_id = user["id"] if user else None
    try:
        deleted_count = clear_history(user_id=user_id)
        return {"message": "All prediction history cleared.", "deleted_count": deleted_count}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to clear history: {str(e)}")


def _compute_analytics():
    """Compute feature importances and per-crop error/uncertainty analysis from dataset and model."""
    global analytics_cache
    if analytics_cache is not None:
        return analytics_cache

    result = {
        "dataset_summary": {
            "total_records": 915,
            "train_records": 732,
            "test_records": 183,
            "total_crops": len(crop_names),
            "features_count": len(features),
            "region": "India",
            "year_range": "2014 - 2024"
        },
        "model_metrics": {
            "selected_model": "Random Forest Regressor (n_estimators=300, min_samples_leaf=2)",
            "mae": 785.33,
            "rmse": 2004.16,
            "r2_score": 0.9745
        },
        "top_features": [],
        "high_uncertainty_crops": [],
        "low_error_crops": []
    }

    if model is not None:
        try:
            regressor = model.named_steps.get("regressor")
            preprocessor = model.named_steps.get("preprocessor")
            if regressor is not None and hasattr(regressor, "feature_importances_") and preprocessor is not None:
                raw_names = preprocessor.get_feature_names_out()
                importances = regressor.feature_importances_
                grouped = {}
                for name, imp in zip(raw_names, importances):
                    if name.startswith("cat__crop_"):
                        clean_name = "Crop Type (One-Hot Encoded)"
                    else:
                        clean_name = (
                            name.replace("num__", "")
                            .replace("fertilizer__nutrient_", "")
                            .replace("__", " · ")
                            .replace("_", " ")
                            .title()
                        )
                    grouped[clean_name] = grouped.get(clean_name, 0.0) + float(imp)

                sorted_feats = sorted(grouped.items(), key=lambda x: x[1], reverse=True)[:10]
                result["top_features"] = [
                    {"feature": k, "importance": round(v * 100, 2)} for k, v in sorted_feats
                ]
        except Exception as e:
            print(f"Warning: Could not extract feature importances: {e}")

    if model is not None and DATA_PATH.exists():
        try:
            df = pd.read_csv(DATA_PATH)
            df = df.dropna(subset=["yield"]).copy()
            if "year" in df.columns:
                result["dataset_summary"]["year_range"] = f"{int(df['year'].min())} - {int(df['year'].max())}"
            result["dataset_summary"]["total_records"] = int(len(df))

            preds = model.predict(df[features])
            df["predicted"] = preds
            df["abs_error"] = (df["yield"] - df["predicted"]).abs()
            df["sq_error"] = (df["yield"] - df["predicted"]) ** 2

            crop_stats = []
            for crop_name, grp in df.groupby("crop"):
                mae = float(grp["abs_error"].mean())
                rmse = float((grp["sq_error"].mean()) ** 0.5)
                std_yield = float(grp["yield"].std()) if len(grp) > 1 else 0.0
                mean_yield = float(grp["yield"].mean())
                crop_stats.append({
                    "crop": crop_name,
                    "samples": int(len(grp)),
                    "mean_yield": round(mean_yield, 2),
                    "mae": round(mae, 2),
                    "rmse": round(rmse, 2),
                    "std_dev": round(std_yield, 2)
                })

            by_uncertainty = sorted(crop_stats, key=lambda x: x["mae"], reverse=True)
            result["high_uncertainty_crops"] = by_uncertainty[:10]
            result["low_error_crops"] = sorted(crop_stats, key=lambda x: x["mae"])[:6]
        except Exception as e:
            print(f"Warning: Could not compute error analysis: {e}")

    analytics_cache = result
    return result


# ANALYTICS: Predictors, Feature Importance & Error/Uncertainty Analysis
@app.get("/analytics")
def get_analytics():
    return _compute_analytics()
