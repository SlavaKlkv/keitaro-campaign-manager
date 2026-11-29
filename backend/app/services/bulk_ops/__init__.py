"""Массовые операции. Публичные импорты сохраняют совместимость."""

from .cleanup import (
    apply_bulk_campaign_cleanup_service as apply_bulk_campaign_cleanup_service,
)
from .cleanup import (
    collect_cleanup_plan as collect_cleanup_plan,
)
from .creation import (
    bulk_create_campaigns_service as bulk_create_campaigns_service,
)
from .creation import (
    clone_campaign_to_geos_service as clone_campaign_to_geos_service,
)
from .domains import (
    apply_bulk_domain_swap_service as apply_bulk_domain_swap_service,
)
from .domains import (
    collect_domain_swap_plan as collect_domain_swap_plan,
)
from .export import (
    export_campaigns_service as export_campaigns_service,
)
from .offers import (
    apply_bulk_offer_replace_service as apply_bulk_offer_replace_service,
)
from .offers import (
    collect_replace_plan as collect_replace_plan,
)
from .state import (
    bulk_update_campaign_state_service as bulk_update_campaign_state_service,
)
from .streams import (
    apply_bulk_stream_update_service as apply_bulk_stream_update_service,
)
from .streams import (
    collect_stream_update_plan as collect_stream_update_plan,
)
