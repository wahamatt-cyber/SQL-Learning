-- ════════════════════════════════════════════════════════════════
-- GRN Entry — PostgreSQL Initialisation Script
-- Run as superuser (postgres) once
-- ════════════════════════════════════════════════════════════════

-- ── Create database & user ────────────────────────────────────
SELECT 'CREATE DATABASE erpdb'
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'erpdb')\gexec

SELECT 'CREATE USER erp_user WITH PASSWORD ''Erp@2024!'''
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'erp_user')\gexec

GRANT ALL PRIVILEGES ON DATABASE erpdb TO erp_user;

\connect erpdb

-- Allow erp_user to use public schema
GRANT USAGE  ON SCHEMA public TO erp_user;
GRANT CREATE ON SCHEMA public TO erp_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES    TO erp_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON SEQUENCES TO erp_user;

-- ── DOCNO sequence ────────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS grn_docno_seq START 1 INCREMENT 1;
GRANT USAGE, SELECT ON SEQUENCE grn_docno_seq TO erp_user;

-- ── SUPPLIER_MASTER ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS supplier_master (
    supplier_id       VARCHAR(20)  PRIMARY KEY,
    supplier_name     VARCHAR(200) NOT NULL,
    supplier_type     VARCHAR(30),
    supplier_group    VARCHAR(5),
    supplier_address  VARCHAR(300),
    supplier_gstno    VARCHAR(20),
    contact_no        VARCHAR(20),
    email             VARCHAR(100),
    city              VARCHAR(100),
    state             VARCHAR(100),
    payment_terms     VARCHAR(50),
    bank_account      VARCHAR(50),
    active_yn         CHAR(1)      DEFAULT 'Y',
    created_on        TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

-- ── GRN_HEADER ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_header (
    docno              VARCHAR(20)   PRIMARY KEY,
    docdate            DATE          NOT NULL,
    fin_year           VARCHAR(10),
    trans_type         VARCHAR(10)   DEFAULT 'GRN',
    po_type            VARCHAR(20),
    item_type          VARCHAR(20),
    supplier_id        VARCHAR(20)   NOT NULL,
    supplier_name      VARCHAR(200),
    supplier_type      VARCHAR(30),
    supplier_address   VARCHAR(300),
    supplier_gstno     VARCHAR(20),
    supplier_group     VARCHAR(5),
    supplier_contact   VARCHAR(20),
    supplier_email     VARCHAR(100),
    supplier_city      VARCHAR(100),
    supplier_state     VARCHAR(100),
    orgpo_no           VARCHAR(30),
    orgpo_date         DATE,
    amdpo_no           VARCHAR(30),
    amdpo_date         DATE,
    po_yn              CHAR(1)       DEFAULT 'Y',
    invoice_no         VARCHAR(30),
    invoice_date       DATE,
    lr_no              VARCHAR(30),
    lr_date            DATE,
    transport_type     VARCHAR(20),
    vehno              VARCHAR(20),
    hiredvehical_no    VARCHAR(20),
    mrn_no             VARCHAR(20),
    gst_mode           VARCHAR(20)   DEFAULT 'CGST+SGST',
    tax_type           VARCHAR(20)   DEFAULT 'Exclusive',
    total_qty          NUMERIC(15,3) DEFAULT 0,
    total_amount       NUMERIC(15,2) DEFAULT 0,
    total_cgst         NUMERIC(15,2) DEFAULT 0,
    total_sgst         NUMERIC(15,2) DEFAULT 0,
    total_igst         NUMERIC(15,2) DEFAULT 0,
    total_landed       NUMERIC(15,2) DEFAULT 0,
    status             VARCHAR(20)   DEFAULT 'DRAFT'
                       CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED','CANCELLED')),
    created_by         VARCHAR(50),
    created_on         TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    updated_on         TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    submitted_by       VARCHAR(50),
    submitted_on       TIMESTAMP,
    approved_by        VARCHAR(50),
    approved_on        TIMESTAMP,
    rejected_by        VARCHAR(50),
    rejected_on        TIMESTAMP,
    reject_reason      VARCHAR(500),
    cancelled_by       VARCHAR(50),
    cancelled_on       TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_grn_header_status   ON grn_header(status);
CREATE INDEX IF NOT EXISTS idx_grn_header_supplier ON grn_header(supplier_id);
CREATE INDEX IF NOT EXISTS idx_grn_header_docdate  ON grn_header(docdate);

-- ── GRN_ITEMS (Tab 0) ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_items (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    item_code         VARCHAR(50),
    other_description VARCHAR(200),
    po_qty            NUMERIC(15,3) DEFAULT 0,
    bill_qty          NUMERIC(15,3) DEFAULT 0,
    qty               NUMERIC(15,3) DEFAULT 0,
    inv_uom           VARCHAR(20),
    basic_rate        NUMERIC(15,4) DEFAULT 0,
    gross_amt         NUMERIC(15,2) DEFAULT 0,
    cgst_amt          NUMERIC(15,2) DEFAULT 0,
    sgst_amt          NUMERIC(15,2) DEFAULT 0,
    igst_amt          NUMERIC(15,2) DEFAULT 0,
    net_amount        NUMERIC(15,2) DEFAULT 0,
    remarks           VARCHAR(300),
    UNIQUE (docno, srno)
);

-- ── GRN_ROYALTY (Tab 1) ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_royalty (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    royality_no       VARCHAR(50),
    royality_date     DATE,
    royality_validto  DATE,
    royality_qty      NUMERIC(15,3) DEFAULT 0,
    royal_uom         VARCHAR(20),
    royality_check    VARCHAR(20),
    UNIQUE (docno, srno)
);

-- ── GRN_TYRES (Tab 2) ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_tyres (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    tyre_itemname     VARCHAR(200),
    tyre_qty          NUMERIC(15,3) DEFAULT 0,
    tyre_no           VARCHAR(50),
    tyre_type         VARCHAR(30),
    tyre_size         VARCHAR(50),
    tyre_make         VARCHAR(100),
    tyre_amount       NUMERIC(15,2) DEFAULT 0,
    UNIQUE (docno, srno)
);

-- ── GRN_WORK_ORDERS (Tab 3) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_work_orders (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    wo_no             VARCHAR(50),
    wo_type           VARCHAR(30),
    wo_finyear        VARCHAR(10),
    workorder_type    VARCHAR(30),
    wo_qty            NUMERIC(15,3) DEFAULT 0,
    wo_rate           NUMERIC(15,4) DEFAULT 0,
    wo_itemname       VARCHAR(200),
    wo_desc           VARCHAR(400),
    UNIQUE (docno, srno)
);

-- ── GRN_TAXES (Tab 4) ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_taxes (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    tax_id            VARCHAR(20),
    tax_name          VARCHAR(50),
    tax_val1          NUMERIC(15,4) DEFAULT 0,
    tax_val2          NUMERIC(15,4) DEFAULT 0,
    actual_amount     NUMERIC(15,2) DEFAULT 0,
    tax_value         NUMERIC(15,2) DEFAULT 0,
    tax_flag          CHAR(1)       DEFAULT 'Y',
    canchange_yn      CHAR(1)       DEFAULT 'Y',
    UNIQUE (docno, srno)
);

-- ── GRN_COMPARTMENTS (Tab 5) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_compartments (
    id                    BIGSERIAL     PRIMARY KEY,
    docno                 VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno                  INTEGER       NOT NULL,
    compartment_no        VARCHAR(50),
    invoice_density       NUMERIC(15,4) DEFAULT 0,
    invoice_temperature   NUMERIC(10,2) DEFAULT 0,
    actual_density        NUMERIC(15,4) DEFAULT 0,
    actual_temperature    NUMERIC(10,2) DEFAULT 0,
    sample_no             VARCHAR(50),
    tax_value             NUMERIC(15,2) DEFAULT 0,
    UNIQUE (docno, srno)
);

-- ── GRN_DOCUMENTS (Tab 6) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_documents (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    doc_id            VARCHAR(20),
    doc_name          VARCHAR(100),
    doc_received      BOOLEAN       DEFAULT FALSE,
    docreceived_date  DATE,
    axpfile_grdattach VARCHAR(200),
    UNIQUE (docno, srno)
);

-- ── GRN_ACCOUNT_SUMMARY (Tab 7) ───────────────────────────────
CREATE TABLE IF NOT EXISTS grn_account_summary (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    accountname       VARCHAR(200),
    billqty           NUMERIC(15,3) DEFAULT 0,
    bamount           NUMERIC(15,2) DEFAULT 0,
    cgst              NUMERIC(15,2) DEFAULT 0,
    sgst              NUMERIC(15,2) DEFAULT 0,
    igst              NUMERIC(15,2) DEFAULT 0,
    fcgst             NUMERIC(15,2) DEFAULT 0,
    freight           NUMERIC(15,2) DEFAULT 0,
    lamount           NUMERIC(15,2) DEFAULT 0,
    namount           NUMERIC(15,2) DEFAULT 0,
    totamt            NUMERIC(15,2) DEFAULT 0,
    UNIQUE (docno, srno)
);

-- ── GRN_BATTERIES (Tab 8) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS grn_batteries (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    bat_itemname      VARCHAR(200),
    bat_make          VARCHAR(100),
    bat_model         VARCHAR(100),
    bat_capacity      VARCHAR(50),
    bat_slno          VARCHAR(50),
    bqty              NUMERIC(15,3) DEFAULT 0,
    bat_rate          NUMERIC(15,4) DEFAULT 0,
    bat_amount        NUMERIC(15,2) DEFAULT 0,
    bat_warranty      VARCHAR(50),
    bat_warfrom       DATE,
    bat_warto         DATE,
    UNIQUE (docno, srno)
);

-- ── GRN_EXCHANGE_BATTERIES (Tab 9) ────────────────────────────
CREATE TABLE IF NOT EXISTS grn_exchange_batteries (
    id                BIGSERIAL     PRIMARY KEY,
    docno             VARCHAR(20)   NOT NULL REFERENCES grn_header(docno) ON DELETE CASCADE,
    srno              INTEGER       NOT NULL,
    exbat_slno        VARCHAR(50),
    exbat_status      VARCHAR(30),
    exbat_warfrom     DATE,
    exbat_warto       DATE,
    noof_plates       NUMERIC(10,0) DEFAULT 0,
    exnoof_plates     NUMERIC(10,0) DEFAULT 0,
    UNIQUE (docno, srno)
);

-- ── GRN_APPROVAL_LOG (audit trail) ────────────────────────────
CREATE TABLE IF NOT EXISTS grn_approval_log (
    id          BIGSERIAL   PRIMARY KEY,
    docno       VARCHAR(20) NOT NULL,
    action      VARCHAR(20) NOT NULL,
    action_by   VARCHAR(50),
    action_on   TIMESTAMP   DEFAULT CURRENT_TIMESTAMP,
    remarks     VARCHAR(500),
    from_status VARCHAR(20),
    to_status   VARCHAR(20)
);
CREATE INDEX IF NOT EXISTS idx_approval_log_docno ON grn_approval_log(docno);

-- ── Grant all tables/sequences to erp_user ────────────────────
GRANT ALL ON ALL TABLES    IN SCHEMA public TO erp_user;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO erp_user;

-- ── Sample supplier data for testing ──────────────────────────
INSERT INTO supplier_master VALUES
  ('SUP001','Tata Steel Ltd','Registered','A','Plot 12, MIDC, Pune','27AATCS1681G1ZU','9823001001','purchase@tatasteel.com','Pune','Maharashtra','30 Days','SB001','Y',NOW()),
  ('SUP002','Hindustan Zinc','Registered','A','Udaipur Industrial Area','08AAACH1234K1ZP','9414001002','hzl@hzl.co.in','Udaipur','Rajasthan','45 Days','SB002','Y',NOW()),
  ('SUP003','Coal India Ltd','Registered','B','Kolkata Head Office','19AAACI0592N1ZM','9433001003','coal@coalindia.in','Kolkata','West Bengal','15 Days','SB003','Y',NOW()),
  ('SUP004','NMDC Limited','Registered','A','Hyderabad Corporate','36AAACN0302Q1ZF','9490001004','nmdc@nmdc.co.in','Hyderabad','Telangana','30 Days','SB004','Y',NOW()),
  ('SUP005','Aditya Birla','Composition','C','Mumbai HQ','27AAACA1234B1ZX','9820001005','vendor@adityabirla.com','Mumbai','Maharashtra','60 Days','SB005','Y',NOW())
ON CONFLICT (supplier_id) DO NOTHING;

\echo '✓ GRN database, tables and sample data created successfully.'
\echo '  Database : erpdb'
\echo '  User     : erp_user / Erp@2024!'
\echo '  Tables   : 12 tables created'
