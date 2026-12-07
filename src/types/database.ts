export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string;
          actor_email: string | null;
          actor_id: string | null;
          actor_role: string | null;
          changed_fields: string[] | null;
          company_id: string | null;
          id: number;
          ip: unknown;
          metadata: NonNullable<Json>;
          new_data: Json | null;
          occurred_at: string;
          old_data: Json | null;
          record_id: string | null;
          table_name: string;
          user_agent: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_email?: string | null;
          actor_id?: string | null;
          actor_role?: string | null;
          changed_fields?: string[] | null;
          company_id?: string | null;
          id?: never;
          ip?: unknown;
          metadata?: NonNullable<Json>;
          new_data?: Json | null;
          occurred_at?: string;
          old_data?: Json | null;
          record_id?: string | null;
          table_name: string;
          user_agent?: string | null;
        };
        Update: {
          action?: string;
          actor_email?: string | null;
          actor_id?: string | null;
          actor_role?: string | null;
          changed_fields?: string[] | null;
          company_id?: string | null;
          id?: never;
          ip?: unknown;
          metadata?: NonNullable<Json>;
          new_data?: Json | null;
          occurred_at?: string;
          old_data?: Json | null;
          record_id?: string | null;
          table_name?: string;
          user_agent?: string | null;
        };
        Relationships: [];
      };
      companies: {
        Row: {
          cnpj: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
          description: string | null;
          founded_on: string | null;
          id: string;
          logo_path: string | null;
          name: string;
          owner_user_id: string | null;
          purge_after: string | null;
          purged_at: string | null;
          segment: string | null;
          slug: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cnpj?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          description?: string | null;
          founded_on?: string | null;
          id?: string;
          logo_path?: string | null;
          name: string;
          owner_user_id?: string | null;
          purge_after?: string | null;
          purged_at?: string | null;
          segment?: string | null;
          slug: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          cnpj?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          description?: string | null;
          founded_on?: string | null;
          id?: string;
          logo_path?: string | null;
          name?: string;
          owner_user_id?: string | null;
          purge_after?: string | null;
          purged_at?: string | null;
          segment?: string | null;
          slug?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "companies_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "companies_deleted_by_fkey";
            columns: ["deleted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "companies_owner_user_id_fkey";
            columns: ["owner_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      company_memberships: {
        Row: {
          accepted_at: string | null;
          company_id: string;
          created_at: string;
          created_by: string | null;
          department_id: string | null;
          hired_on: string | null;
          id: string;
          invite_expires_at: string | null;
          invited_at: string | null;
          invited_by: string | null;
          job_title: string | null;
          last_access_at: string | null;
          role_id: string;
          status: string;
          suspended_at: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          department_id?: string | null;
          hired_on?: string | null;
          id?: string;
          invite_expires_at?: string | null;
          invited_at?: string | null;
          invited_by?: string | null;
          job_title?: string | null;
          last_access_at?: string | null;
          role_id: string;
          status?: string;
          suspended_at?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          accepted_at?: string | null;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          department_id?: string | null;
          hired_on?: string | null;
          id?: string;
          invite_expires_at?: string | null;
          invited_at?: string | null;
          invited_by?: string | null;
          job_title?: string | null;
          last_access_at?: string | null;
          role_id?: string;
          status?: string;
          suspended_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "company_memberships_company_id_department_id_fkey";
            columns: ["company_id", "department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "company_memberships_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_memberships_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_memberships_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_memberships_role_id_fkey";
            columns: ["role_id"];
            isOneToOne: false;
            referencedRelation: "roles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_memberships_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      company_settings: {
        Row: {
          brand_color: string | null;
          company_id: string;
          contact_email: string | null;
          contact_phone: string | null;
          currency: string;
          invoice_lead_days: number;
          late_fee_percent: number;
          monthly_interest_percent: number;
          notification_preferences: NonNullable<Json>;
          reminder_days_before: number;
          timezone: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          brand_color?: string | null;
          company_id: string;
          contact_email?: string | null;
          contact_phone?: string | null;
          currency?: string;
          invoice_lead_days?: number;
          late_fee_percent?: number;
          monthly_interest_percent?: number;
          notification_preferences?: NonNullable<Json>;
          reminder_days_before?: number;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          brand_color?: string | null;
          company_id?: string;
          contact_email?: string | null;
          contact_phone?: string | null;
          currency?: string;
          invoice_lead_days?: number;
          late_fee_percent?: number;
          monthly_interest_percent?: number;
          notification_preferences?: NonNullable<Json>;
          reminder_days_before?: number;
          timezone?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "company_settings_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: true;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_settings_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      connected_systems: {
        Row: {
          base_url: string;
          capabilities: NonNullable<Json>;
          company_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          kind: string;
          last_command_at: string | null;
          last_error: string | null;
          last_event_at: string | null;
          last_sync_at: string | null;
          name: string;
          product_id: string | null;
          secret_hint: string | null;
          secret_id: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          base_url: string;
          capabilities?: NonNullable<Json>;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind?: string;
          last_command_at?: string | null;
          last_error?: string | null;
          last_event_at?: string | null;
          last_sync_at?: string | null;
          name: string;
          product_id?: string | null;
          secret_hint?: string | null;
          secret_id?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          base_url?: string;
          capabilities?: NonNullable<Json>;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind?: string;
          last_command_at?: string | null;
          last_error?: string | null;
          last_event_at?: string | null;
          last_sync_at?: string | null;
          name?: string;
          product_id?: string | null;
          secret_hint?: string | null;
          secret_id?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "connected_systems_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: true;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "connected_systems_company_id_product_id_fkey";
            columns: ["company_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "connected_systems_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_events: {
        Row: {
          actor_id: string | null;
          company_id: string;
          created_at: string;
          customer_id: string;
          description: string | null;
          id: string;
          metadata: NonNullable<Json>;
          occurred_at: string;
          title: string;
          type: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          company_id: string;
          created_at?: string;
          customer_id: string;
          description?: string | null;
          id?: string;
          metadata?: NonNullable<Json>;
          occurred_at?: string;
          title: string;
          type: string;
        };
        Update: {
          actor_id?: string | null;
          company_id?: string;
          created_at?: string;
          customer_id?: string;
          description?: string | null;
          id?: string;
          metadata?: NonNullable<Json>;
          occurred_at?: string;
          title?: string;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customer_events_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customer_events_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "customer_events_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "customer_events_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
        ];
      };
      customers: {
        Row: {
          anonymized_at: string | null;
          company_id: string;
          contract_start_on: string | null;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          deleted_by: string | null;
          document: string | null;
          document_type: string | null;
          email: string | null;
          full_name: string;
          id: string;
          notes: string | null;
          phone: string | null;
          product_id: string | null;
          sales_owner_id: string | null;
          source: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          anonymized_at?: string | null;
          company_id: string;
          contract_start_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          document?: string | null;
          document_type?: string | null;
          email?: string | null;
          full_name: string;
          id?: string;
          notes?: string | null;
          phone?: string | null;
          product_id?: string | null;
          sales_owner_id?: string | null;
          source?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          anonymized_at?: string | null;
          company_id?: string;
          contract_start_on?: string | null;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          deleted_by?: string | null;
          document?: string | null;
          document_type?: string | null;
          email?: string | null;
          full_name?: string;
          id?: string;
          notes?: string | null;
          phone?: string | null;
          product_id?: string | null;
          sales_owner_id?: string | null;
          source?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "customers_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customers_company_id_product_id_fkey";
            columns: ["company_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "customers_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customers_deleted_by_fkey";
            columns: ["deleted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customers_sales_owner_id_fkey";
            columns: ["sales_owner_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      data_subject_requests: {
        Row: {
          company_id: string;
          completed_at: string | null;
          created_at: string;
          created_by: string | null;
          customer_id: string | null;
          details: string | null;
          due_at: string;
          handled_by: string | null;
          id: string;
          request_type: string;
          requester_email: string | null;
          requester_name: string;
          resolution_notes: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          company_id: string;
          completed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          details?: string | null;
          due_at?: string;
          handled_by?: string | null;
          id?: string;
          request_type: string;
          requester_email?: string | null;
          requester_name: string;
          resolution_notes?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          company_id?: string;
          completed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string | null;
          details?: string | null;
          due_at?: string;
          handled_by?: string | null;
          id?: string;
          request_type?: string;
          requester_email?: string | null;
          requester_name?: string;
          resolution_notes?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "data_subject_requests_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "data_subject_requests_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "data_subject_requests_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "data_subject_requests_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "data_subject_requests_handled_by_fkey";
            columns: ["handled_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      departments: {
        Row: {
          company_id: string;
          created_at: string;
          id: string;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          company_id: string;
          created_at?: string;
          id?: string;
          name: string;
          updated_at?: string;
        };
        Update: {
          company_id?: string;
          created_at?: string;
          id?: string;
          name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "departments_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
        ];
      };
      external_accounts: {
        Row: {
          account_created_at: string | null;
          auto_debit: NonNullable<Json>;
          billing: NonNullable<Json>;
          business_name: string | null;
          cancel_requested_at: string | null;
          company_id: string;
          courtesy: boolean;
          created_at: string;
          customer_id: string;
          data: NonNullable<Json>;
          due_day: number | null;
          email: string | null;
          external_id: string;
          external_status: string | null;
          free_months: number;
          id: string;
          last_access_at: string | null;
          next_due_date: string | null;
          plan_code: string | null;
          plan_name: string | null;
          plan_price: number | null;
          referral: NonNullable<Json>;
          signed_term_at: string | null;
          status: string;
          suspended_at: string | null;
          synced_at: string;
          system_id: string;
          team_members: number | null;
          team: Json;
          term_version: string | null;
          trial_ends_on: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          account_created_at?: string | null;
          auto_debit?: NonNullable<Json>;
          billing?: NonNullable<Json>;
          business_name?: string | null;
          cancel_requested_at?: string | null;
          company_id: string;
          courtesy?: boolean;
          created_at?: string;
          customer_id: string;
          data?: NonNullable<Json>;
          due_day?: number | null;
          email?: string | null;
          external_id: string;
          external_status?: string | null;
          free_months?: number;
          id?: string;
          last_access_at?: string | null;
          next_due_date?: string | null;
          plan_code?: string | null;
          plan_name?: string | null;
          plan_price?: number | null;
          referral?: NonNullable<Json>;
          signed_term_at?: string | null;
          status: string;
          suspended_at?: string | null;
          synced_at?: string;
          system_id: string;
          team_members?: number | null;
          team?: Json;
          term_version?: string | null;
          trial_ends_on?: string | null;
          updated_at?: string;
        };
        Update: {
          account_created_at?: string | null;
          auto_debit?: NonNullable<Json>;
          billing?: NonNullable<Json>;
          business_name?: string | null;
          cancel_requested_at?: string | null;
          company_id?: string;
          courtesy?: boolean;
          created_at?: string;
          customer_id?: string;
          data?: NonNullable<Json>;
          due_day?: number | null;
          email?: string | null;
          external_id?: string;
          external_status?: string | null;
          free_months?: number;
          id?: string;
          last_access_at?: string | null;
          next_due_date?: string | null;
          plan_code?: string | null;
          plan_name?: string | null;
          plan_price?: number | null;
          referral?: NonNullable<Json>;
          signed_term_at?: string | null;
          status?: string;
          suspended_at?: string | null;
          synced_at?: string;
          system_id?: string;
          team_members?: number | null;
          team?: Json;
          term_version?: string | null;
          trial_ends_on?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "external_accounts_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "external_accounts_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "external_accounts_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "external_accounts_company_id_system_id_fkey";
            columns: ["company_id", "system_id"];
            isOneToOne: false;
            referencedRelation: "connected_systems";
            referencedColumns: ["company_id", "id"];
          },
        ];
      };
      financial_transactions: {
        Row: {
          actor_id: string | null;
          amount: number;
          category: string | null;
          company_id: string;
          created_at: string;
          customer_id: string | null;
          description: string;
          direction: string;
          id: string;
          invoice_id: string | null;
          kind: string;
          metadata: NonNullable<Json>;
          occurred_on: string;
          payment_id: string | null;
          reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          amount: number;
          category?: string | null;
          company_id: string;
          created_at?: string;
          customer_id?: string | null;
          description: string;
          direction: string;
          id?: string;
          invoice_id?: string | null;
          kind: string;
          metadata?: NonNullable<Json>;
          occurred_on?: string;
          payment_id?: string | null;
          reason?: string | null;
        };
        Update: {
          actor_id?: string | null;
          amount?: number;
          category?: string | null;
          company_id?: string;
          created_at?: string;
          customer_id?: string | null;
          description?: string;
          direction?: string;
          id?: string;
          invoice_id?: string | null;
          kind?: string;
          metadata?: NonNullable<Json>;
          occurred_on?: string;
          payment_id?: string | null;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "financial_transactions_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "financial_transactions_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "financial_transactions_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "financial_transactions_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "financial_transactions_company_id_invoice_id_fkey";
            columns: ["company_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "financial_transactions_company_id_invoice_id_fkey";
            columns: ["company_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "financial_transactions_company_id_payment_id_fkey";
            columns: ["company_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["company_id", "id"];
          },
        ];
      };
      integrations: {
        Row: {
          company_id: string | null;
          config: NonNullable<Json>;
          created_at: string;
          enabled: boolean;
          id: string;
          kind: string;
          last_error: string | null;
          last_event_at: string | null;
          provider: string;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          company_id?: string | null;
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind: string;
          last_error?: string | null;
          last_event_at?: string | null;
          provider: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          company_id?: string | null;
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind?: string;
          last_error?: string | null;
          last_event_at?: string | null;
          provider?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "integrations_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "integrations_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      invoices: {
        Row: {
          amount: number;
          amount_paid: number;
          cancel_reason: string | null;
          canceled_at: string | null;
          canceled_by: string | null;
          company_id: string;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          description: string;
          discount: number;
          due_date: string;
          external_ref: string | null;
          external_system_id: string | null;
          fine: number;
          gateway_charge_id: string | null;
          gateway_payment_url: string | null;
          gateway_provider: string | null;
          id: string;
          interest: number;
          notes: string | null;
          number: number;
          overdue_notified_at: string | null;
          paid_at: string | null;
          payment_method: string | null;
          period_end: string | null;
          period_start: string | null;
          status: string;
          subscription_id: string | null;
          total: number | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          amount_paid?: number;
          cancel_reason?: string | null;
          canceled_at?: string | null;
          canceled_by?: string | null;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          description: string;
          discount?: number;
          due_date: string;
          external_ref?: string | null;
          external_system_id?: string | null;
          fine?: number;
          gateway_charge_id?: string | null;
          gateway_payment_url?: string | null;
          gateway_provider?: string | null;
          id?: string;
          interest?: number;
          notes?: string | null;
          number?: never;
          overdue_notified_at?: string | null;
          paid_at?: string | null;
          payment_method?: string | null;
          period_end?: string | null;
          period_start?: string | null;
          status?: string;
          subscription_id?: string | null;
          total?: never;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          amount_paid?: number;
          cancel_reason?: string | null;
          canceled_at?: string | null;
          canceled_by?: string | null;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          description?: string;
          discount?: number;
          due_date?: string;
          external_ref?: string | null;
          external_system_id?: string | null;
          fine?: number;
          gateway_charge_id?: string | null;
          gateway_payment_url?: string | null;
          gateway_provider?: string | null;
          id?: string;
          interest?: number;
          notes?: string | null;
          number?: never;
          overdue_notified_at?: string | null;
          paid_at?: string | null;
          payment_method?: string | null;
          period_end?: string | null;
          period_start?: string | null;
          status?: string;
          subscription_id?: string | null;
          total?: never;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_canceled_by_fkey";
            columns: ["canceled_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoices_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "invoices_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "invoices_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoices_company_id_subscription_id_fkey";
            columns: ["company_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "invoices_company_id_subscription_id_fkey";
            columns: ["company_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "invoices_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoices_external_fk";
            columns: ["company_id", "external_system_id"];
            isOneToOne: false;
            referencedRelation: "connected_systems";
            referencedColumns: ["company_id", "id"];
          },
        ];
      };
      notifications: {
        Row: {
          body: string | null;
          company_id: string | null;
          created_at: string;
          id: string;
          link: string | null;
          metadata: NonNullable<Json>;
          read_at: string | null;
          severity: string;
          title: string;
          type: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body?: string | null;
          company_id?: string | null;
          created_at?: string;
          id?: string;
          link?: string | null;
          metadata?: NonNullable<Json>;
          read_at?: string | null;
          severity?: string;
          title: string;
          type: string;
          user_id: string;
        };
        Update: {
          body?: string | null;
          company_id?: string | null;
          created_at?: string;
          id?: string;
          link?: string | null;
          metadata?: NonNullable<Json>;
          read_at?: string | null;
          severity?: string;
          title?: string;
          type?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      payment_methods: {
        Row: {
          company_id: string;
          created_at: string;
          enabled: boolean;
          id: string;
          instructions: string | null;
          method: string;
          provider: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          company_id: string;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          instructions?: string | null;
          method: string;
          provider?: string | null;
          updated_at?: string;
        };
        Update: {
          company_id?: string;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          instructions?: string | null;
          method?: string;
          provider?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payment_methods_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          amount: number;
          company_id: string;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          external_ref: string | null;
          external_system_id: string | null;
          gateway_provider: string | null;
          gateway_transaction_id: string | null;
          id: string;
          invoice_id: string;
          kind: string;
          method: string;
          notes: string | null;
          paid_at: string;
          reason: string | null;
          refunded_payment_id: string | null;
          source: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          external_ref?: string | null;
          external_system_id?: string | null;
          gateway_provider?: string | null;
          gateway_transaction_id?: string | null;
          id?: string;
          invoice_id: string;
          kind?: string;
          method: string;
          notes?: string | null;
          paid_at?: string;
          reason?: string | null;
          refunded_payment_id?: string | null;
          source: string;
        };
        Update: {
          amount?: number;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          external_ref?: string | null;
          external_system_id?: string | null;
          gateway_provider?: string | null;
          gateway_transaction_id?: string | null;
          id?: string;
          invoice_id?: string;
          kind?: string;
          method?: string;
          notes?: string | null;
          paid_at?: string;
          reason?: string | null;
          refunded_payment_id?: string | null;
          source?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payments_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "payments_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "payments_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_company_id_invoice_id_fkey";
            columns: ["company_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "payments_company_id_invoice_id_fkey";
            columns: ["company_id", "invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "payments_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_external_fk";
            columns: ["company_id", "external_system_id"];
            isOneToOne: false;
            referencedRelation: "connected_systems";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "payments_refunded_payment_id_fkey";
            columns: ["refunded_payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["id"];
          },
        ];
      };
      permissions: {
        Row: {
          action: string;
          description: string | null;
          key: string;
          label: string;
          module: string;
          sort_order: number;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          description?: string | null;
          key: string;
          label: string;
          module: string;
          sort_order?: number;
        };
        Update: {
          action?: string;
          description?: string | null;
          key?: string;
          label?: string;
          module?: string;
          sort_order?: number;
        };
        Relationships: [];
      };
      plans: {
        Row: {
          active: boolean;
          amount: number;
          billing_interval: string;
          company_id: string;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          id: string;
          interval_count: number;
          name: string;
          product_id: string;
          trial_days: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          amount: number;
          billing_interval: string;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          interval_count?: number;
          name: string;
          product_id: string;
          trial_days?: number;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          amount?: number;
          billing_interval?: string;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          id?: string;
          interval_count?: number;
          name?: string;
          product_id?: string;
          trial_days?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "plans_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "plans_company_id_product_id_fkey";
            columns: ["company_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "plans_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_admins: {
        Row: {
          created_at: string;
          created_by: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "platform_admins_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      products: {
        Row: {
          active: boolean;
          company_id: string;
          created_at: string;
          created_by: string | null;
          deleted_at: string | null;
          description: string | null;
          id: string;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          name: string;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          deleted_at?: string | null;
          description?: string | null;
          id?: string;
          name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "products_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "products_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          email: string;
          full_name: string;
          id: string;
          last_seen_at: string | null;
          phone: string | null;
          theme: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          avatar_url?: string | null;
          created_at?: string;
          email: string;
          full_name?: string;
          id: string;
          last_seen_at?: string | null;
          phone?: string | null;
          theme?: string;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string;
          email?: string;
          full_name?: string;
          id?: string;
          last_seen_at?: string | null;
          phone?: string | null;
          theme?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      role_permissions: {
        Row: {
          created_at: string;
          permission_key: string;
          role_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          permission_key: string;
          role_id: string;
        };
        Update: {
          created_at?: string;
          permission_key?: string;
          role_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_key_fkey";
            columns: ["permission_key"];
            isOneToOne: false;
            referencedRelation: "permissions";
            referencedColumns: ["key"];
          },
          {
            foreignKeyName: "role_permissions_role_id_fkey";
            columns: ["role_id"];
            isOneToOne: false;
            referencedRelation: "roles";
            referencedColumns: ["id"];
          },
        ];
      };
      roles: {
        Row: {
          company_id: string | null;
          created_at: string;
          created_by: string | null;
          description: string | null;
          id: string;
          is_system: boolean;
          key: string;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          company_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          id?: string;
          is_system?: boolean;
          key: string;
          name: string;
          updated_at?: string;
        };
        Update: {
          company_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          id?: string;
          is_system?: boolean;
          key?: string;
          name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "roles_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "roles_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      subscriptions: {
        Row: {
          amount: number;
          anchor_day: number;
          billing_interval: string;
          cancel_reason: string | null;
          canceled_at: string | null;
          company_id: string;
          created_at: string;
          created_by: string | null;
          customer_id: string;
          description: string | null;
          end_date: string | null;
          external_ref: string | null;
          external_system_id: string | null;
          gateway_provider: string | null;
          gateway_subscription_id: string | null;
          id: string;
          interval_count: number;
          next_billing_date: string | null;
          notes: string | null;
          payment_method: string;
          plan_id: string | null;
          product_id: string | null;
          start_date: string;
          status: string;
          trial_ends_on: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          anchor_day: number;
          billing_interval: string;
          cancel_reason?: string | null;
          canceled_at?: string | null;
          company_id: string;
          created_at?: string;
          created_by?: string | null;
          customer_id: string;
          description?: string | null;
          end_date?: string | null;
          external_ref?: string | null;
          external_system_id?: string | null;
          gateway_provider?: string | null;
          gateway_subscription_id?: string | null;
          id?: string;
          interval_count?: number;
          next_billing_date?: string | null;
          notes?: string | null;
          payment_method?: string;
          plan_id?: string | null;
          product_id?: string | null;
          start_date: string;
          status?: string;
          trial_ends_on?: string | null;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          anchor_day?: number;
          billing_interval?: string;
          cancel_reason?: string | null;
          canceled_at?: string | null;
          company_id?: string;
          created_at?: string;
          created_by?: string | null;
          customer_id?: string;
          description?: string | null;
          end_date?: string | null;
          external_ref?: string | null;
          external_system_id?: string | null;
          gateway_provider?: string | null;
          gateway_subscription_id?: string | null;
          id?: string;
          interval_count?: number;
          next_billing_date?: string | null;
          notes?: string | null;
          payment_method?: string;
          plan_id?: string | null;
          product_id?: string | null;
          start_date?: string;
          status?: string;
          trial_ends_on?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subscriptions_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_plan_id_fkey";
            columns: ["company_id", "plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_product_id_fkey";
            columns: ["company_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "subscriptions_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "subscriptions_external_fk";
            columns: ["company_id", "external_system_id"];
            isOneToOne: false;
            referencedRelation: "connected_systems";
            referencedColumns: ["company_id", "id"];
          },
        ];
      };
      system_commands: {
        Row: {
          action: string;
          attempts: number;
          company_id: string;
          completed_at: string | null;
          created_at: string;
          customer_id: string | null;
          error: string | null;
          external_id: string | null;
          http_status: number | null;
          id: string;
          payload: NonNullable<Json>;
          requested_by: string | null;
          result: Json | null;
          retryable: boolean;
          sent_at: string | null;
          status: string;
          system_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          attempts?: number;
          company_id: string;
          completed_at?: string | null;
          created_at?: string;
          customer_id?: string | null;
          error?: string | null;
          external_id?: string | null;
          http_status?: number | null;
          id?: string;
          payload?: NonNullable<Json>;
          requested_by?: string | null;
          result?: Json | null;
          retryable?: boolean;
          sent_at?: string | null;
          status?: string;
          system_id: string;
          updated_at?: string;
        };
        Update: {
          action?: string;
          attempts?: number;
          company_id?: string;
          completed_at?: string | null;
          created_at?: string;
          customer_id?: string | null;
          error?: string | null;
          external_id?: string | null;
          http_status?: number | null;
          id?: string;
          payload?: NonNullable<Json>;
          requested_by?: string | null;
          result?: Json | null;
          retryable?: boolean;
          sent_at?: string | null;
          status?: string;
          system_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "system_commands_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "system_commands_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "system_commands_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "system_commands_company_id_system_id_fkey";
            columns: ["company_id", "system_id"];
            isOneToOne: false;
            referencedRelation: "connected_systems";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "system_commands_requested_by_fkey";
            columns: ["requested_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      system_events: {
        Row: {
          attempts: number;
          company_id: string;
          error: string | null;
          event_id: string;
          event_type: string;
          external_id: string | null;
          id: string;
          processed_at: string | null;
          received_at: string;
          status: string;
          system_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          company_id: string;
          error?: string | null;
          event_id: string;
          event_type: string;
          external_id?: string | null;
          id?: string;
          processed_at?: string | null;
          received_at?: string;
          status?: string;
          system_id: string;
        };
        Update: {
          attempts?: number;
          company_id?: string;
          error?: string | null;
          event_id?: string;
          event_type?: string;
          external_id?: string | null;
          id?: string;
          processed_at?: string | null;
          received_at?: string;
          status?: string;
          system_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "system_events_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "system_events_company_id_system_id_fkey";
            columns: ["company_id", "system_id"];
            isOneToOne: false;
            referencedRelation: "connected_systems";
            referencedColumns: ["company_id", "id"];
          },
        ];
      };
      system_settings: {
        Row: {
          description: string | null;
          key: string;
          updated_at: string;
          updated_by: string | null;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          description?: string | null;
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          value: NonNullable<Json>;
        };
        Update: {
          description?: string | null;
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          value?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "system_settings_updated_by_fkey";
            columns: ["updated_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      webhook_events: {
        Row: {
          attempts: number;
          company_id: string | null;
          error: string | null;
          event_id: string;
          event_type: string | null;
          id: string;
          payload: NonNullable<Json>;
          processed_at: string | null;
          provider: string;
          received_at: string;
          signature_valid: boolean;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          company_id?: string | null;
          error?: string | null;
          event_id: string;
          event_type?: string | null;
          id?: string;
          payload: NonNullable<Json>;
          processed_at?: string | null;
          provider: string;
          received_at?: string;
          signature_valid: boolean;
          status?: string;
        };
        Update: {
          attempts?: number;
          company_id?: string | null;
          error?: string | null;
          event_id?: string;
          event_type?: string | null;
          id?: string;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          provider?: string;
          received_at?: string;
          signature_valid?: boolean;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "webhook_events_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      customers_overview: {
        Row: {
          anonymized_at: string | null;
          company_id: string;
          company_name: string;
          contract_start_on: string | null;
          created_at: string;
          deleted_at: string | null;
          document: string | null;
          document_type: string | null;
          email: string | null;
          full_name: string;
          id: string;
          last_event_at: string | null;
          phone: string | null;
          product_id: string | null;
          product_name: string | null;
          sales_owner_id: string | null;
          sales_owner_name: string | null;
          source: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "customers_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customers_company_id_product_id_fkey";
            columns: ["company_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "customers_sales_owner_id_fkey";
            columns: ["sales_owner_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      invoices_overview: {
        Row: {
          amount: number;
          amount_paid: number;
          balance: number | null;
          cancel_reason: string | null;
          canceled_at: string | null;
          company_id: string;
          company_name: string;
          created_at: string;
          customer_id: string;
          customer_name: string | null;
          days_overdue: number | null;
          description: string;
          discount: number;
          due_date: string;
          effective_status: string | null;
          fine: number;
          gateway_payment_url: string | null;
          gateway_provider: string | null;
          id: string;
          interest: number;
          notes: string | null;
          number: number;
          paid_at: string | null;
          payment_method: string | null;
          period_end: string | null;
          period_start: string | null;
          status: string;
          subscription_id: string | null;
          total: number | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "invoices_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "invoices_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "invoices_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "invoices_company_id_subscription_id_fkey";
            columns: ["company_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "invoices_company_id_subscription_id_fkey";
            columns: ["company_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "subscriptions_overview";
            referencedColumns: ["company_id", "id"];
          },
        ];
      };
      members_overview: {
        Row: {
          accepted_at: string | null;
          company_id: string;
          company_name: string;
          created_at: string;
          department_id: string | null;
          department_name: string | null;
          email: string | null;
          full_name: string;
          hired_on: string | null;
          id: string;
          invite_expired: boolean | null;
          invite_expires_at: string | null;
          invited_at: string | null;
          job_title: string | null;
          last_access_at: string | null;
          phone: string | null;
          role_id: string;
          role_key: string;
          role_name: string;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "company_memberships_company_id_department_id_fkey";
            columns: ["company_id", "department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "company_memberships_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_memberships_role_id_fkey";
            columns: ["role_id"];
            isOneToOne: false;
            referencedRelation: "roles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_memberships_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      subscriptions_overview: {
        Row: {
          amount: number;
          anchor_day: number;
          billing_interval: string;
          cancel_reason: string | null;
          canceled_at: string | null;
          company_id: string;
          company_name: string;
          created_at: string;
          customer_id: string;
          customer_name: string | null;
          description: string | null;
          end_date: string | null;
          id: string;
          interval_count: number;
          monthly_amount: number | null;
          next_billing_date: string | null;
          notes: string | null;
          payment_method: string;
          plan_id: string | null;
          plan_name: string | null;
          product_id: string | null;
          product_name: string | null;
          start_date: string;
          status: string;
          trial_ends_on: string | null;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "subscriptions_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_customer_id_fkey";
            columns: ["company_id", "customer_id"];
            isOneToOne: false;
            referencedRelation: "customers_overview";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_plan_id_fkey";
            columns: ["company_id", "plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["company_id", "id"];
          },
          {
            foreignKeyName: "subscriptions_company_id_product_id_fkey";
            columns: ["company_id", "product_id"];
            isOneToOne: false;
            referencedRelation: "products";
            referencedColumns: ["company_id", "id"];
          },
        ];
      };
    };
    Functions: {
      accept_pending_invitations: { Args: Record<PropertyKey, never>; Returns: number };
      add_financial_entry: {
        Args: {
          p_amount: number;
          p_category?: string;
          p_company_id: string;
          p_description: string;
          p_kind: string;
          p_notes?: string;
          p_occurred_on?: string;
        };
        Returns: string;
      };
      adjust_invoice: {
        Args: {
          p_description?: string;
          p_discount?: number;
          p_due_date?: string;
          p_invoice_id: string;
          p_reason: string;
        };
        Returns: undefined;
      };
      apply_gateway_event: {
        Args: {
          p_amount: number;
          p_charge_id: string;
          p_event_type: string;
          p_invoice_ref: string;
          p_method?: string;
          p_paid_at?: string;
          p_provider: string;
          p_transaction_id: string;
        };
        Returns: Json;
      };
      archive_customer: { Args: { p_customer_id: string }; Returns: undefined };
      can_invite_member: { Args: { p_company_id: string; p_role_id: string }; Returns: Json };
      can_view_integrations: { Args: Record<PropertyKey, never>; Returns: boolean };
      cancel_invoice: { Args: { p_invoice_id: string; p_reason: string }; Returns: undefined };
      cancel_subscription: {
        Args: { p_cancel_open_invoices?: boolean; p_reason: string; p_subscription_id: string };
        Returns: Json;
      };
      check_rate_limit: {
        Args: { p_key: string; p_max: number; p_window_seconds: number };
        Returns: boolean;
      };
      company_impact_summary: { Args: { p_company_id: string }; Returns: Json };
      company_member_options: {
        Args: { p_company_id: string };
        Returns: {
          full_name: string;
          user_id: string;
        }[];
      };
      complete_system_command: {
        Args: {
          p_command_id: string;
          p_error?: string;
          p_http_status?: number;
          p_ok: boolean;
          p_result?: Json;
          p_retryable?: boolean;
        };
        Returns: Json;
      };
      create_connected_system: {
        Args: { p_base_url: string; p_company_id: string; p_name: string };
        Returns: Json;
      };
      create_invoice: {
        Args: {
          p_amount: number;
          p_company_id: string;
          p_customer_id: string;
          p_description: string;
          p_discount?: number;
          p_due_date: string;
          p_notes?: string;
          p_payment_method?: string;
        };
        Returns: string;
      };
      create_subscription: {
        Args: {
          p_amount?: number;
          p_billing_interval?: string;
          p_company_id: string;
          p_customer_id: string;
          p_description?: string;
          p_end_date?: string;
          p_interval_count?: number;
          p_notes?: string;
          p_payment_method?: string;
          p_plan_id?: string;
          p_start_date?: string;
          p_trial_days?: number;
        };
        Returns: string;
      };
      current_user_has_permission: {
        Args: { p_company_id: string; p_permission: string };
        Returns: boolean;
      };
      dashboard_company_cards: {
        Args: { p_month_start?: string };
        Returns: {
          active_subscriptions: number;
          billed_month: number;
          company_id: string;
          customers: number;
          logo_path: string;
          mrr: number;
          name: string;
          overdue: number;
          pending: number;
          received_month: number;
          received_previous_month: number;
          slug: string;
          status: string;
        }[];
      };
      dashboard_overview: {
        Args: { p_company_id?: string; p_from: string; p_to: string };
        Returns: Json;
      };
      dashboard_timeseries: {
        Args: { p_company_id?: string; p_months?: number; p_to: string };
        Returns: {
          billed: number;
          company_id: string;
          company_name: string;
          customers_new: number;
          customers_total: number;
          month: string;
          mrr: number;
          overdue: number;
          received: number;
        }[];
      };
      delete_company: {
        Args: { p_company_id: string; p_confirm_name: string; p_confirmation_password: string };
        Returns: Json;
      };
      delete_role: { Args: { p_role_id: string }; Returns: undefined };
      delinquency_report: {
        Args: { p_company_id?: string };
        Returns: {
          bucket: string;
          company_id: string;
          company_name: string;
          customer_id: string;
          customer_name: string;
          customer_status: string;
          days_overdue: number;
          email: string;
          oldest_due_date: string;
          overdue_amount: number;
          overdue_invoices: number;
          phone: string;
        }[];
      };
      finance_summary: {
        Args: { p_company_id?: string; p_from: string; p_to: string };
        Returns: Json;
      };
      get_my_context: { Args: Record<PropertyKey, never>; Returns: Json };
      ingest_system_event: {
        Args: { p_event_id: string; p_event_type: string; p_payload: Json; p_system_id: string };
        Returns: Json;
      };
      invite_member: {
        Args: {
          p_company_id: string;
          p_department_id?: string;
          p_email: string;
          p_hired_on?: string;
          p_job_title?: string;
          p_role_id: string;
        };
        Returns: Json;
      };
      invoice_late_charges: { Args: { p_invoice_id: string; p_on?: string }; Returns: Json };
      lgpd_anonymize_customer: {
        Args: { p_confirm_name?: string; p_customer_id: string; p_request_id?: string };
        Returns: Json;
      };
      lgpd_export_customer: {
        Args: { p_customer_id: string; p_request_id?: string };
        Returns: Json;
      };
      pause_subscription: {
        Args: { p_reason?: string; p_subscription_id: string };
        Returns: undefined;
      };
      purge_company: {
        Args: { p_company_id: string; p_confirm_name: string; p_confirmation_password: string };
        Returns: Json;
      };
      refund_payment: {
        Args: { p_amount: number; p_payment_id: string; p_reason: string };
        Returns: Json;
      };
      register_payment: {
        Args: {
          p_amount: number;
          p_apply_charges?: boolean;
          p_invoice_id: string;
          p_method: string;
          p_notes?: string;
          p_paid_on?: string;
        };
        Returns: string;
      };
      remove_member: { Args: { p_membership_id: string }; Returns: Json };
      report_access_denied: {
        Args: { p_company_id?: string; p_resource: string };
        Returns: undefined;
      };
      report_catalog: { Args: Record<PropertyKey, never>; Returns: Json };
      report_data: {
        Args: {
          p_company_id?: string;
          p_export?: boolean;
          p_filters?: Json;
          p_format?: string;
          p_from?: string;
          p_report: string;
          p_to?: string;
        };
        Returns: Json;
      };
      reprocess_webhook_event: { Args: { p_event_id: string }; Returns: Json };
      request_system_command: {
        Args: {
          p_action: string;
          p_confirm?: string;
          p_customer_id?: string;
          p_payload?: Json;
          p_system_id: string;
        };
        Returns: Json;
      };
      restore_company: { Args: { p_company_id: string }; Returns: Json };
      restore_customer: { Args: { p_customer_id: string }; Returns: undefined };
      resume_subscription: { Args: { p_subscription_id: string }; Returns: undefined };
      retry_system_command: { Args: { p_command_id: string }; Returns: Json };
      rotate_connected_system_secret: { Args: { p_system_id: string }; Returns: Json };
      run_billing_for_company: { Args: { p_company_id: string }; Returns: Json };
      save_integration: {
        Args: { p_company_id: string; p_config?: Json; p_enabled: boolean; p_provider: string };
        Returns: string;
      };
      save_role: {
        Args: {
          p_company_id: string;
          p_description: string;
          p_name: string;
          p_permissions: string[];
          p_role_id: string;
        };
        Returns: string;
      };
      set_confirmation_password: {
        Args: { p_current_password?: string; p_new_password: string };
        Returns: Json;
      };
      set_member_status: {
        Args: { p_membership_id: string; p_status: string };
        Returns: undefined;
      };
      system_command_begin: { Args: { p_command_id: string; p_user_id: string }; Returns: Json };
      system_jobs_status: {
        Args: Record<PropertyKey, never>;
        Returns: {
          finished_at: string;
          job: string;
          last_run_date: string;
          result: Json;
        }[];
      };
      system_webhook_secret: { Args: { p_system_id: string }; Returns: Json };
      touch_last_access: { Args: Record<PropertyKey, never>; Returns: undefined };
      update_connected_system: {
        Args: { p_base_url?: string; p_enabled?: boolean; p_name?: string; p_system_id: string };
        Returns: Json;
      };
      update_member: {
        Args: {
          p_department_id?: string;
          p_hired_on?: string;
          p_job_title?: string;
          p_membership_id: string;
          p_role_id: string;
        };
        Returns: undefined;
      };
      update_subscription: {
        Args: {
          p_amount?: number;
          p_clear_end_date?: boolean;
          p_description?: string;
          p_end_date?: string;
          p_notes?: string;
          p_payment_method?: string;
          p_plan_id?: string;
          p_subscription_id: string;
        };
        Returns: undefined;
      };
      update_system_setting: {
        Args: { p_confirmation_password?: string; p_key: string; p_value: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
