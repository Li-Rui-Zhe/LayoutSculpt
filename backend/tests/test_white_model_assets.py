from backend.app.ai_requests import furnishing_schema
from backend.app.schemas import Furnishing


def test_model_cannot_assign_catalog_provenance():
    fields = furnishing_schema(Furnishing, library=True)["$defs"]["Furniture"]["properties"]
    assert "panorama_asset" not in fields
