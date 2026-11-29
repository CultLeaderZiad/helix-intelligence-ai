"""The 'show keyword matches' fallback must not show ads that never mention the query (no database needed)."""
from types import SimpleNamespace

from app.services.discover_service import _query_tokens, loosely_related


def ad(**kw):
    base = dict(brand_name="", headline="", body="", landing_domain="")
    base.update(kw)
    return SimpleNamespace(**base)


def test_profile_links_use_the_account_name_as_the_word_to_look_for():
    assert _query_tokens("https://x.com/treg_ai") == ["treg"]
    assert _query_tokens("https://www.facebook.com/nike") == ["nike"]
    assert _query_tokens("odoo") == ["odoo"]


def test_an_unrelated_ad_is_not_a_match():
    assert not loosely_related(ad(brand_name="Le Secret des Deux Destins", headline="Le Mecano est le Seigneur", landing_domain="m.dramawave.com"), "https://x.com/treg_ai")
    assert not loosely_related(ad(brand_name="Made To Scale", headline="1 billion contacts", landing_domain="instagram.com"), "https://x.com/treg_ai")


def test_an_ad_that_names_the_brand_is_a_match():
    assert loosely_related(ad(brand_name="Stream Odoo ستريم أودو"), "odoo")
    assert loosely_related(ad(body="Switch to treg for follower analysis"), "https://x.com/treg_ai")
    assert loosely_related(ad(landing_domain="fikra3.odoo.com"), "odoo")


def test_only_whole_words_count():
    assert not loosely_related(ad(body="Kepner-Tregoe and the Pre-Mortem"), "https://x.com/treg_ai")
    assert not loosely_related(ad(headline="HANNA F1 - Lideri i Tregut!"), "https://x.com/treg_ai")
    assert loosely_related(ad(body="Treg ek claudeai skill hai"), "https://x.com/treg_ai")
    assert loosely_related(ad(landing_domain="treg.to"), "https://x.com/treg_ai")
