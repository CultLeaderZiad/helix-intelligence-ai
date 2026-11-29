"""Plan gating is enforced on the server, per plan (no database needed)."""
from app.api.routers import agent as agent_router
from app.services import admin_service


def _features_required(router):
    names = []
    for dep in router.dependencies:
        closure = getattr(dep.dependency, "__closure__", None) or ()
        for cell in closure:
            if isinstance(cell.cell_contents, str):
                names.append(cell.cell_contents)
    return names


def test_ask_helix_is_its_own_grantable_feature_and_gates_the_whole_agent_router():
    assert "ask_helix" in admin_service.GRANTABLE_FEATURES
    assert "ask_helix" in _features_required(agent_router.router)
    assert "discover" not in _features_required(agent_router.router)  # a Discover-only plan must not reach the agent


def test_the_four_other_features_are_still_separate_flags():
    assert {"discover", "swipe_files", "monitors", "team_accounts"} <= set(admin_service.GRANTABLE_FEATURES)
