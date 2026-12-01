export interface HealthIssue {
  code: string;
  severity: "error" | "warning" | string;
  stream_id?: number | null;
  message: string;
}

export interface KeitaroProfileInfo {
  id: string;
  name: string;
  base_url: string;
  demo_mode: boolean;
  is_default: boolean;
}

export interface HealthNotifyResponse {
  checked_campaigns: number;
  unhealthy_campaigns: number;
  delivered_channels: string[];
  errors: string[];
  issues_preview: Array<{
    campaign_id: number;
    campaign_name: string;
    status: string;
    issues: string[];
  }>;
}
