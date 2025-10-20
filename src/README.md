# ReachInbox - Real-Time AI Email Onebox

ReachInbox is a real-time AI-powered email assistant designed to provide:

- Instant IMAP synchronization without polling.
- AI-based email categorization.
- Searchable storage with Elasticsearch.
- Suggested replies powered by a Retrieval-Augmented Generation (RAG) pipeline.
- Slack and webhook notifications for interested leads.
- Simple frontend interface for email management.

---

## Table of Contents

1. [Features](#features)  
2. [Architecture Overview](#architecture-overview)  
3. [Getting Started](#getting-started)  
4. [Docker Setup](#docker-setup)  
5. [Environment Variables](#environment-variables)  
6. [Backend Services](#backend-services)  
7. [Frontend](#frontend)  
8. [RAG and Suggested Replies](#rag-and-suggested-replies)  
9. [License](#license)  

---

## Features

- **IMAP IDLE Sync:** Real-time email synchronization without polling.  
- **Elasticsearch Indexing:** Emails are indexed immediately for fast search and filtering.  
- **AI Categorization:** Emails are automatically labeled as `Interested`, `Meeting Booked`, `Not Interested`, `Spam`, or `Out of Office`.  
- **RAG Pipeline:** Suggests professional email replies based on context from a vector database.  
- **Slack & Webhooks:** Notifications for actionable emails.  
- **Simple UI:** Allows searching, filtering, and displaying emails with AI tags.

---

## Architecture Overview

The system has three main components:

1. **IMAP Sync Service**  
   - Connects to multiple email accounts.  
   - Maintains real-time connections using IMAP IDLE.  

2. **Persistence Layer**  
   - **Elasticsearch:** Stores email content for full-text search.  
   - **Vector Database (Qdrant):** Stores embeddings for product data to support RAG.  

3. **API/Web Layer**  
   - Node.js/TypeScript backend with REST endpoints for search, suggested replies, and email management.  
   - Frontend interface (HTML/React) to display and filter emails.

---



