"""
Unified Database Module (Supports both Local/Cloud MySQL and PostgreSQL).
- Uses MySQL if MYSQL_URL or MYSQL_HOST/MYSQL_USER/MYSQL_DATABASE is set.
- Falls back to PostgreSQL if DATABASE_URL starts with postgres:// or postgresql://.
"""

import os
import hashlib
import secrets
from pathlib import Path
from typing import List, Dict, Any, Optional
from urllib.parse import urlparse, parse_qs

import pymysql
from pymysql.cursors import DictCursor
import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _get_mysql_config() -> Optional[Dict[str, Any]]:
    url = os.getenv("MYSQL_URL") or os.getenv("DATABASE_URL")
    if url and url.startswith("mysql"):
        parsed = urlparse(url.replace("mysql+pymysql://", "mysql://", 1))
        query = parse_qs(parsed.query)
        cfg: Dict[str, Any] = {
            "host": parsed.hostname or "localhost",
            "port": parsed.port or 3306,
            "user": parsed.username or "root",
            "password": parsed.password or "",
            "database": parsed.path.lstrip("/") or "agricultural_yield",
            "cursorclass": DictCursor,
            "autocommit": False,
        }
        ssl_mode = (query.get("ssl-mode") or query.get("sslmode") or [""])[0].lower()
        if ssl_mode in ("required", "require", "verify_ca", "verify_identity") or os.getenv("MYSQL_SSL", "").lower() == "true":
            cfg["ssl"] = {"ssl": {}}
        return cfg

    host = os.getenv("MYSQL_HOST")
    user = os.getenv("MYSQL_USER")
    database = os.getenv("MYSQL_DATABASE")
    if host and user and database:
        cfg = {
            "host": host,
            "port": int(os.getenv("MYSQL_PORT", "3306")),
            "user": user,
            "password": os.getenv("MYSQL_PASSWORD", ""),
            "database": database,
            "cursorclass": DictCursor,
            "autocommit": False,
        }
        if os.getenv("MYSQL_SSL", "").lower() == "true":
            cfg["ssl"] = {"ssl": {}}
        return cfg

    return None


def _get_postgres_url() -> Optional[str]:
    url = os.getenv("DATABASE_URL")
    if url and (url.startswith("postgres://") or url.startswith("postgresql://")):
        return url
    return None


def _db_backend() -> Optional[str]:
    if _get_mysql_config() is not None:
        return "mysql"
    if _get_postgres_url() is not None:
        return "postgres"
    return None


def is_db_configured() -> bool:
    return _db_backend() is not None


def get_connection():
    backend = _db_backend()
    if backend == "mysql":
        return pymysql.connect(**_get_mysql_config())
    if backend == "postgres":
        return psycopg2.connect(_get_postgres_url(), cursor_factory=RealDictCursor)
    raise RuntimeError("No MySQL or PostgreSQL database is configured.")


def _hash_password(password: str, salt: Optional[str] = None) -> str:
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}${dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt, _ = stored_hash.split("$", 1)
        return secrets.compare_digest(_hash_password(password, salt), stored_hash)
    except Exception:
        return False


def init_db() -> bool:
    backend = _db_backend()
    if not backend:
        print("Warning: No database configuration found. Persistence is disabled.")
        return False

    try:
        if backend == "mysql":
            cfg = _get_mysql_config()
            db_name = cfg["database"]
            server_cfg = {k: v for k, v in cfg.items() if k != "database"}
            with pymysql.connect(**server_cfg) as conn:
                with conn.cursor() as cur:
                    cur.execute(f"CREATE DATABASE IF NOT EXISTS `{db_name}`;")
                conn.commit()

            with get_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS users (
                            id INT AUTO_INCREMENT PRIMARY KEY,
                            name VARCHAR(120) NOT NULL,
                            identifier VARCHAR(120) NOT NULL UNIQUE,
                            password_hash VARCHAR(255) NOT NULL,
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                        );
                    """)
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS sessions (
                            token VARCHAR(128) PRIMARY KEY,
                            user_id INT NOT NULL,
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                        );
                    """)
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS predictions (
                            id INT AUTO_INCREMENT PRIMARY KEY,
                            user_id INT NULL,
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            crop VARCHAR(255) NOT NULL,
                            year INT NOT NULL,
                            crop_area_harvested DOUBLE NOT NULL,
                            predicted_yield DOUBLE NOT NULL,
                            estimated_total_production_tonnes DOUBLE NOT NULL
                        );
                    """)
                    cur.execute("SHOW COLUMNS FROM predictions LIKE 'user_id';")
                    if not cur.fetchone():
                        cur.execute("ALTER TABLE predictions ADD COLUMN user_id INT NULL AFTER id;")
                conn.commit()
            print(f"MySQL database '{db_name}' initialized successfully.")
            return True

        # PostgreSQL
        with get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS users (
                        id SERIAL PRIMARY KEY,
                        name VARCHAR(120) NOT NULL,
                        identifier VARCHAR(120) NOT NULL UNIQUE,
                        password_hash VARCHAR(255) NOT NULL,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    );
                """)
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS sessions (
                        token VARCHAR(128) PRIMARY KEY,
                        user_id INTEGER NOT NULL,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    );
                """)
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS predictions (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER NULL,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        crop VARCHAR(255) NOT NULL,
                        year INTEGER NOT NULL,
                        crop_area_harvested DOUBLE PRECISION NOT NULL,
                        predicted_yield DOUBLE PRECISION NOT NULL,
                        estimated_total_production_tonnes DOUBLE PRECISION NOT NULL
                    );
                """)
                cur.execute("ALTER TABLE predictions ADD COLUMN IF NOT EXISTS user_id INTEGER NULL;")
            conn.commit()
        print("PostgreSQL database initialized successfully.")
        return True
    except Exception as e:
        print(f"Warning: Could not initialize database ({backend}): {e}")
        return False


# --- AUTHENTICATION ---
def register_user(name: str, identifier: str, password: str) -> Dict[str, Any]:
    backend = _db_backend()
    identifier = identifier.strip().lower()
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE identifier = %s;", (identifier,))
            if cur.fetchone():
                raise ValueError("An account with this phone or email already exists.")

            pw_hash = _hash_password(password)
            if backend == "postgres":
                cur.execute(
                    "INSERT INTO users (name, identifier, password_hash) VALUES (%s, %s, %s) RETURNING id;",
                    (name.strip(), identifier, pw_hash),
                )
                user_id = cur.fetchone()["id"]
            else:
                cur.execute(
                    "INSERT INTO users (name, identifier, password_hash) VALUES (%s, %s, %s);",
                    (name.strip(), identifier, pw_hash),
                )
                user_id = cur.lastrowid

            token = secrets.token_urlsafe(32)
            cur.execute("INSERT INTO sessions (token, user_id) VALUES (%s, %s);", (token, user_id))
        conn.commit()
    return {"token": token, "user": {"id": user_id, "name": name.strip(), "identifier": identifier}}


def login_user(identifier: str, password: str) -> Optional[Dict[str, Any]]:
    identifier = identifier.strip().lower()
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name, identifier, password_hash FROM users WHERE identifier = %s;", (identifier,))
            user = cur.fetchone()
            if not user or not _verify_password(password, user["password_hash"]):
                return None

            token = secrets.token_urlsafe(32)
            cur.execute("INSERT INTO sessions (token, user_id) VALUES (%s, %s);", (token, user["id"]))
        conn.commit()
    return {
        "token": token,
        "user": {"id": user["id"], "name": user["name"], "identifier": user["identifier"]},
    }


def get_user_by_token(token: str) -> Optional[Dict[str, Any]]:
    if not token or not is_db_configured():
        return None
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT u.id, u.name, u.identifier
                FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token = %s;
                """,
                (token,),
            )
            row = cur.fetchone()
            return dict(row) if row else None


def logout_token(token: str) -> None:
    if not token or not is_db_configured():
        return
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM sessions WHERE token = %s;", (token,))
        conn.commit()


# --- PREDICTION CRUD ---
def save_prediction(
    crop: str,
    year: int,
    area: float,
    predicted_yield: float,
    total_tonnes: float,
    user_id: Optional[int] = None,
) -> Optional[int]:
    backend = _db_backend()
    if not backend:
        return None

    with get_connection() as conn:
        with conn.cursor() as cur:
            if backend == "postgres":
                cur.execute(
                    """
                    INSERT INTO predictions (
                        user_id, crop, year, crop_area_harvested, predicted_yield, estimated_total_production_tonnes
                    )
                    VALUES (%s, %s, %s, %s, %s, %s)
                    RETURNING id;
                    """,
                    (user_id, crop, year, area, predicted_yield, total_tonnes),
                )
                record_id = cur.fetchone()["id"]
            else:
                cur.execute(
                    """
                    INSERT INTO predictions (
                        user_id, crop, year, crop_area_harvested, predicted_yield, estimated_total_production_tonnes
                    )
                    VALUES (%s, %s, %s, %s, %s, %s);
                    """,
                    (user_id, crop, year, area, predicted_yield, total_tonnes),
                )
                record_id = cur.lastrowid
        conn.commit()
        return record_id


def _ts_expr(backend: str) -> str:
    if backend == "postgres":
        return "TO_CHAR(created_at, 'YYYY-MM-DD HH24:MI:SS') AS timestamp"
    return "DATE_FORMAT(created_at, '%%Y-%%m-%%d %%H:%%i:%%s') AS timestamp"


def get_history(limit: int = 50, user_id: Optional[int] = None) -> List[Dict[str, Any]]:
    backend = _db_backend()
    if not backend:
        return []

    ts = _ts_expr(backend)
    with get_connection() as conn:
        with conn.cursor() as cur:
            if user_id is not None:
                cur.execute(
                    f"""
                    SELECT id, user_id, {ts}, crop, year, crop_area_harvested, predicted_yield, estimated_total_production_tonnes
                    FROM predictions
                    WHERE user_id = %s
                    ORDER BY id DESC
                    LIMIT %s;
                    """,
                    (user_id, limit),
                )
            else:
                cur.execute(
                    f"""
                    SELECT id, user_id, {ts}, crop, year, crop_area_harvested, predicted_yield, estimated_total_production_tonnes
                    FROM predictions
                    ORDER BY id DESC
                    LIMIT %s;
                    """,
                    (limit,),
                )
            return [dict(row) for row in cur.fetchall()]


def get_prediction_by_id(record_id: int) -> Optional[Dict[str, Any]]:
    backend = _db_backend()
    if not backend:
        return None

    ts = _ts_expr(backend)
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                SELECT id, user_id, {ts}, crop, year, crop_area_harvested, predicted_yield, estimated_total_production_tonnes
                FROM predictions
                WHERE id = %s;
                """,
                (record_id,),
            )
            row = cur.fetchone()
            return dict(row) if row else None


def update_prediction(
    record_id: int,
    crop: str,
    year: int,
    area: float,
    predicted_yield: float,
    total_tonnes: float,
    user_id: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    if not is_db_configured():
        return None

    with get_connection() as conn:
        with conn.cursor() as cur:
            if user_id is not None:
                cur.execute(
                    """
                    UPDATE predictions
                    SET crop = %s, year = %s, crop_area_harvested = %s, predicted_yield = %s, estimated_total_production_tonnes = %s
                    WHERE id = %s AND user_id = %s;
                    """,
                    (crop, year, area, predicted_yield, total_tonnes, record_id, user_id),
                )
            else:
                cur.execute(
                    """
                    UPDATE predictions
                    SET crop = %s, year = %s, crop_area_harvested = %s, predicted_yield = %s, estimated_total_production_tonnes = %s
                    WHERE id = %s;
                    """,
                    (crop, year, area, predicted_yield, total_tonnes, record_id),
                )
            affected = cur.rowcount
        conn.commit()

    if affected == 0:
        return None
    return get_prediction_by_id(record_id)


def delete_prediction(record_id: int, user_id: Optional[int] = None) -> bool:
    if not is_db_configured():
        return False

    with get_connection() as conn:
        with conn.cursor() as cur:
            if user_id is not None:
                cur.execute("DELETE FROM predictions WHERE id = %s AND user_id = %s;", (record_id, user_id))
            else:
                cur.execute("DELETE FROM predictions WHERE id = %s;", (record_id,))
            affected = cur.rowcount
        conn.commit()
        return affected > 0


def clear_history(user_id: Optional[int] = None) -> int:
    if not is_db_configured():
        return 0

    with get_connection() as conn:
        with conn.cursor() as cur:
            if user_id is not None:
                cur.execute("DELETE FROM predictions WHERE user_id = %s;", (user_id,))
            else:
                cur.execute("DELETE FROM predictions;")
            deleted_count = cur.rowcount
        conn.commit()
        return deleted_count
