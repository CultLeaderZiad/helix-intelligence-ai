from pydantic import BaseModel, field_validator
from typing import Optional, Dict, Any, List

class SearchParams(BaseModel):
    query: Optional[str] = None
    filters: Optional[Dict[str, Any]] = None
    sort: Optional[str] = None
    page: Optional[int] = 1
    page_size: Optional[int] = 20
    # Which language the ad-library query should be sent in.
    query_language: Optional[str] = "en"

    @field_validator("filters")
    @classmethod
    def _search_filters(cls, value: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        from app.services.scraping.search_filters import normalize_search_filters

        return normalize_search_filters(value)

    @field_validator("query_language")
    @classmethod
    def _lang(cls, value: Optional[str]) -> str:
        raw = (value or "en").strip().lower()
        if raw.startswith("ar"):
            return "ar"
        return "en"

class Job(BaseModel):
    job_id: str
    # The searched text, so a client can list and re-open past searches
    # from the server instead of only from browser storage.
    query: Optional[str] = None
    status: str
    progress: float
    stage: str
    stage_label: str
    stage_index: int
    stages_total: int
    records_found: int
    elapsed_ms: int
    created_at: str
    completed_at: Optional[str] = None
    deadline_at: Optional[str] = None
    error: Optional[str] = None
    # 'service_restart' when the process died mid-run, 'error' when the
    # pipeline itself failed. Lets the UI say which happened instead of
    # blaming the user's search.
    failure_kind: Optional[str] = None
    entity_profile: Optional[Dict[str, Any]] = None
    # Advertiser pages seen in the results ({page_id, name, ads}), best guess
    # first. Search a page_id to get exactly that page's ads.
    page_candidates: List[Dict[str, Any]] = []
    # The English text an Arabic search was also run with, if any.
    also_searched: Optional[str] = None
