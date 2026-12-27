export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      event_logs: {
        Row: {
          anon_id: string | null
          created_at: string
          event_name: string
          id: number
          properties: NonNullable<Json>
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          anon_id?: string | null
          created_at?: string
          event_name: string
          id?: never
          properties?: NonNullable<Json>
          user_id?: string | null
        }
        Update: {
          anon_id?: string | null
          created_at?: string
          event_name?: string
          id?: never
          properties?: NonNullable<Json>
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "event_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredient_aliases: {
        Row: {
          alias: string
          id: number
          ingredient_id: number
        }
        ComputedFields: never
        Insert: {
          alias: string
          id?: never
          ingredient_id: number
        }
        Update: {
          alias?: string
          id?: never
          ingredient_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_aliases_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredient_unit_conversions: {
        Row: {
          amount: number
          base_unit: string
          id: number
          ingredient_id: number
          unit: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          base_unit: string
          id?: never
          ingredient_id: number
          unit: string
        }
        Update: {
          amount?: number
          base_unit?: string
          id?: never
          ingredient_id?: number
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredient_unit_conversions_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
        ]
      }
      ingredients: {
        Row: {
          category: string
          default_unit: string
          id: number
          is_always_available: boolean
          is_basic_seasoning: boolean
          name: string
          name_key: string
          owner_id: string | null
          shelf_life_freezer_days: number | null
          shelf_life_fridge_days: number | null
          shelf_life_room_days: number | null
          shelf_life_source: string | null
          storage_type: string
        }
        ComputedFields: never
        Insert: {
          category: string
          default_unit: string
          id?: never
          is_always_available?: boolean
          is_basic_seasoning?: boolean
          name: string
          name_key?: never
          owner_id?: string | null
          shelf_life_freezer_days?: number | null
          shelf_life_fridge_days?: number | null
          shelf_life_room_days?: number | null
          shelf_life_source?: string | null
          storage_type: string
        }
        Update: {
          category?: string
          default_unit?: string
          id?: never
          is_always_available?: boolean
          is_basic_seasoning?: boolean
          name?: string
          name_key?: never
          owner_id?: string | null
          shelf_life_freezer_days?: number | null
          shelf_life_fridge_days?: number | null
          shelf_life_room_days?: number | null
          shelf_life_source?: string | null
          storage_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "ingredients_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory: {
        Row: {
          created_at: string
          expires_at: string | null
          expires_source: string | null
          finished_at: string | null
          id: number
          ingredient_id: number
          purchased_at: string | null
          quantity: number | null
          recognition_item_id: number | null
          source: string
          status: string
          storage_type: string
          unit: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string | null
          expires_source?: string | null
          finished_at?: string | null
          id?: never
          ingredient_id: number
          purchased_at?: string | null
          quantity?: number | null
          recognition_item_id?: number | null
          source: string
          status?: string
          storage_type: string
          unit: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          expires_source?: string | null
          finished_at?: string | null
          id?: never
          ingredient_id?: number
          purchased_at?: string | null
          quantity?: number | null
          recognition_item_id?: number | null
          source?: string
          status?: string
          storage_type?: string
          unit?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_recognition_item_id_fkey"
            columns: ["recognition_item_id"]
            isOneToOne: false
            referencedRelation: "recognition_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      invite_codes: {
        Row: {
          active: boolean
          code: string
          created_at: string
          id: number
          max_uses: number
          note: string | null
          used_count: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          id?: never
          max_uses: number
          note?: string | null
          used_count?: number
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          id?: never
          max_uses?: number
          note?: string | null
          used_count?: number
        }
        Relationships: []
      }
      notification_delivery_claims: {
        Row: {
          claimed_at: string
          notification_date: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          notification_date: string
          user_id: string
        }
        Update: {
          claimed_at?: string
          notification_date?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_delivery_claims_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          breakfast_notify_enabled: boolean
          breakfast_notify_hour: number
          created_at: string
          dinner_notify_enabled: boolean
          dinner_notify_hour: number
          expiry_notify_enabled: boolean
          id: string
          image_consent_at: string | null
          invite_code_id: number | null
          invited_at: string | null
          last_notified_on: string | null
          lunch_notify_enabled: boolean
          lunch_notify_hour: number
          nickname: string | null
          notify_days_before: number
          notify_hour: number
          onboarded_at: string | null
          recipe_notify_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          breakfast_notify_enabled?: boolean
          breakfast_notify_hour?: number
          created_at?: string
          dinner_notify_enabled?: boolean
          dinner_notify_hour?: number
          expiry_notify_enabled?: boolean
          id: string
          image_consent_at?: string | null
          invite_code_id?: number | null
          invited_at?: string | null
          last_notified_on?: string | null
          lunch_notify_enabled?: boolean
          lunch_notify_hour?: number
          nickname?: string | null
          notify_days_before?: number
          notify_hour?: number
          onboarded_at?: string | null
          recipe_notify_enabled?: boolean
        }
        Update: {
          breakfast_notify_enabled?: boolean
          breakfast_notify_hour?: number
          created_at?: string
          dinner_notify_enabled?: boolean
          dinner_notify_hour?: number
          expiry_notify_enabled?: boolean
          id?: string
          image_consent_at?: string | null
          invite_code_id?: number | null
          invited_at?: string | null
          last_notified_on?: string | null
          lunch_notify_enabled?: boolean
          lunch_notify_hour?: number
          nickname?: string | null
          notify_days_before?: number
          notify_hour?: number
          onboarded_at?: string | null
          recipe_notify_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "profiles_invite_code_id_fkey"
            columns: ["invite_code_id"]
            isOneToOne: false
            referencedRelation: "invite_codes"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: number
          p256dh: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: never
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: never
          p256dh?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      recipe_ingredients: {
        Row: {
          alternative_group: string | null
          alternative_group_minimum: number | null
          id: number
          ingredient_id: number | null
          ingredient_role: string | null
          is_optional: boolean
          is_unmatched_seasoning: boolean | null
          quantity: number | null
          raw_text: string
          recipe_id: number
          recipe_name: string | null
          recipe_name_key: string | null
          unit: string | null
        }
        ComputedFields: never
        Insert: {
          alternative_group?: string | null
          alternative_group_minimum?: number | null
          id?: never
          ingredient_id?: number | null
          ingredient_role?: string | null
          is_optional?: boolean
          is_unmatched_seasoning?: boolean | null
          quantity?: number | null
          raw_text: string
          recipe_id: number
          recipe_name?: string | null
          recipe_name_key?: never
          unit?: string | null
        }
        Update: {
          alternative_group?: string | null
          alternative_group_minimum?: number | null
          id?: never
          ingredient_id?: number | null
          ingredient_role?: string | null
          is_optional?: boolean
          is_unmatched_seasoning?: boolean | null
          quantity?: number | null
          raw_text?: string
          recipe_id?: number
          recipe_name?: string | null
          recipe_name_key?: never
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recipe_ingredients_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recipe_ingredients_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      recipe_social_metadata: {
        Row: {
          channel_name: string
          is_recommendable: boolean
          is_trending: boolean
          is_video_active: boolean
          published_at: string | null
          recipe_id: number
          reviewed_at: string
          video_title: string
          video_url: string
        }
        ComputedFields: never
        Insert: {
          channel_name: string
          is_recommendable?: boolean
          is_trending?: boolean
          is_video_active: boolean
          published_at?: string | null
          recipe_id: number
          reviewed_at: string
          video_title: string
          video_url: string
        }
        Update: {
          channel_name?: string
          is_recommendable?: boolean
          is_trending?: boolean
          is_video_active?: boolean
          published_at?: string | null
          recipe_id?: number
          reviewed_at?: string
          video_title?: string
          video_url?: string
        }
        Relationships: [
          {
            foreignKeyName: "recipe_social_metadata_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: true
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
        ]
      }
      recipes: {
        Row: {
          cook_method: string | null
          cook_time_min: number | null
          description: string | null
          id: number
          image_url: string | null
          is_recommendable: boolean
          recipe_type: string | null
          servings: number | null
          source: string | null
          source_id: string | null
          steps: NonNullable<Json>
          title: string
        }
        ComputedFields: never
        Insert: {
          cook_method?: string | null
          cook_time_min?: number | null
          description?: string | null
          id?: never
          image_url?: string | null
          is_recommendable?: boolean
          recipe_type?: string | null
          servings?: number | null
          source?: string | null
          source_id?: string | null
          steps?: NonNullable<Json>
          title: string
        }
        Update: {
          cook_method?: string | null
          cook_time_min?: number | null
          description?: string | null
          id?: never
          image_url?: string | null
          is_recommendable?: boolean
          recipe_type?: string | null
          servings?: number | null
          source?: string | null
          source_id?: string | null
          steps?: NonNullable<Json>
          title?: string
        }
        Relationships: []
      }
      recognition_items: {
        Row: {
          amount_unit: string | null
          confidence: number | null
          expires_at: string | null
          id: number
          ingredient_id: number | null
          needs_review: boolean
          package_amount: number | null
          price: number | null
          quantity: number | null
          raw_name: string
          recognition_id: number
          unit: string | null
        }
        ComputedFields: never
        Insert: {
          amount_unit?: string | null
          confidence?: number | null
          expires_at?: string | null
          id?: never
          ingredient_id?: number | null
          needs_review?: boolean
          package_amount?: number | null
          price?: number | null
          quantity?: number | null
          raw_name: string
          recognition_id: number
          unit?: string | null
        }
        Update: {
          amount_unit?: string | null
          confidence?: number | null
          expires_at?: string | null
          id?: never
          ingredient_id?: number | null
          needs_review?: boolean
          package_amount?: number | null
          price?: number | null
          quantity?: number | null
          raw_name?: string
          recognition_id?: number
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recognition_items_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recognition_items_recognition_id_fkey"
            columns: ["recognition_id"]
            isOneToOne: false
            referencedRelation: "recognitions"
            referencedColumns: ["id"]
          },
        ]
      }
      recognition_usage: {
        Row: {
          updated_at: string
          usage_date: string
          used: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          updated_at?: string
          usage_date: string
          used: number
          user_id: string
        }
        Update: {
          updated_at?: string
          usage_date?: string
          used?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recognition_usage_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      recognitions: {
        Row: {
          ai_result: NonNullable<Json>
          anon_id: string | null
          created_at: string
          id: number
          image_path: string | null
          purchased_at: string | null
          source_type: string
          store_name: string | null
          total_price: number | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          ai_result: NonNullable<Json>
          anon_id?: string | null
          created_at?: string
          id?: never
          image_path?: string | null
          purchased_at?: string | null
          source_type: string
          store_name?: string | null
          total_price?: number | null
          user_id?: string | null
        }
        Update: {
          ai_result?: NonNullable<Json>
          anon_id?: string | null
          created_at?: string
          id?: never
          image_path?: string | null
          purchased_at?: string | null
          source_type?: string
          store_name?: string | null
          total_price?: number | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recognitions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shopping_list: {
        Row: {
          added_at: string
          ingredient_id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_at?: string
          ingredient_id: number
          user_id: string
        }
        Update: {
          added_at?: string
          ingredient_id?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shopping_list_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shopping_list_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_excluded_groups: {
        Row: {
          group_key: string
          off_ingredient_ids: number[]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          group_key: string
          off_ingredient_ids?: number[]
          user_id: string
        }
        Update: {
          group_key?: string
          off_ingredient_ids?: number[]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_excluded_groups_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_ingredient_prefs: {
        Row: {
          id: number
          ingredient_id: number
          kind: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: never
          ingredient_id: number
          kind: string
          user_id: string
        }
        Update: {
          id?: never
          ingredient_id?: number
          kind?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_ingredient_prefs_ingredient_id_fkey"
            columns: ["ingredient_id"]
            isOneToOne: false
            referencedRelation: "ingredients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_ingredient_prefs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      withdrawn_users: {
        Row: {
          anon_id: string
          signed_up_at: string
          withdrawn_at: string
        }
        ComputedFields: never
        Insert: {
          anon_id: string
          signed_up_at: string
          withdrawn_at?: string
        }
        Update: {
          anon_id?: string
          signed_up_at?: string
          withdrawn_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      my_recipe_ingredient_links: {
        Row: {
          category: string | null
          ingredient_id: number | null
          name: string | null
          recipe_id: number | null
          recipe_ingredient_id: number | null
        }
        Relationships: [
          {
            foreignKeyName: "recipe_ingredients_recipe_id_fkey"
            columns: ["recipe_id"]
            isOneToOne: false
            referencedRelation: "recipes"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      add_custom_ingredient: {
        Args: {
          p_category: string
          p_default_unit: string
          p_name: string
          p_storage_type: string
        }
        Returns: Json
      }
      complete_cooking: {
        Args: { p_ingredients: Json; p_recipe_id: number; p_request_id: string }
        Returns: Json
      }
      complete_onboarding: {
        Args: {
          p_excluded_groups?: Json
          p_excluded_ids: number[]
          p_ingredient_ids?: number[]
          p_removed_excluded_ids?: number[]
          p_removed_group_keys?: string[]
          p_removed_staple_ids?: number[]
          p_staple_ids: number[]
        }
        Returns: Json
      }
      consumption_calendar: { Args: { p_month: string }; Returns: Json }
      cooking_ticket: { Args: { p_request_id: string }; Returns: Json }
      cooking_unit_factor: {
        Args: { p_ingredient_id: number; p_unit: string }
        Returns: {
          base_unit: string
          factor: number
        }[]
      }
      give_image_consent: { Args: Record<PropertyKey, never>; Returns: Json }
      ingredient_name_key: { Args: { p_name: string }; Returns: string }
      mark_beta_invited: { Args: { p_user_id: string }; Returns: undefined }
      merge_custom_ingredients: { Args: Record<PropertyKey, never>; Returns: number }
      read_excluded_groups: {
        Args: { p_groups: Json }
        Returns: {
          group_key: string
          off_ingredient_ids: number[]
        }[]
      }
      redeem_invite_code: { Args: { p_code: string }; Returns: Json }
      save_manual_entry: { Args: { p_entry: Json }; Returns: Json }
      save_recognition: {
        Args: { p_inventory: Json; p_items: Json; p_recognition_id: number }
        Returns: Json
      }
      update_ingredient_prefs: {
        Args: {
          p_excluded_groups?: Json
          p_excluded_ids: number[]
          p_staple_ids: number[]
        }
        Returns: Json
      }
      use_recognition_quota: { Args: { p_limit: number }; Returns: boolean }
      user_image_paths: { Args: { p_user_id: string }; Returns: string[] }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
