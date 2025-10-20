import { Client } from '@elastic/elasticsearch';
import { EmailDocument } from './ImapSyncService';
import * as dotenv from 'dotenv';
dotenv.config();

const INDEX_NAME = 'emails';

export class ElasticsearchService {
    private client: Client;
    private host: string;

    constructor() {
        this.host = process.env.ELASTICSEARCH_HOST || 'http://localhost:9200';
        this.client = new Client({ node: this.host });
    }

    /**
     * Pings the server and attempts to create the index if it doesn't exist.
     */
    public async initialize(): Promise<void> {
        console.log(`[ES] Connecting to Elasticsearch at ${this.host}...`);
        try {
            // 2.1 Initialize Elasticsearch Client and Define Mapping
            await this.client.ping();
            console.log('[ES] Successfully connected to Elasticsearch.');

            const indexExists = await this.client.indices.exists({ index: INDEX_NAME });

            if (!indexExists) {
                console.log(`[ES] Index '${INDEX_NAME}' does not exist. Creating mapping...`);
                await this.client.indices.create({
                    index: INDEX_NAME,
                    body: {
                        mappings: {
                            properties: {
                                id: { type: 'keyword' }, // Used for primary key lookup
                                accountId: { type: 'keyword' }, // For fast filtering
                                folder: { type: 'keyword' }, // For fast filtering
                                subject: { type: 'text' }, // For full-text search
                                body: { type: 'text' }, // For full-text search
                                from: { type: 'text' }, // Consider using 'text' or 'keyword' based on search need
                                to: { type: 'text' }, // Consider using 'text' or 'keyword' based on search need
                                date: { type: 'date' },
                                aiCategory: { type: 'keyword' }
                            }
                        }
                    }
                });
                console.log(`[ES] Index '${INDEX_NAME}' created successfully.`);
            } else {
                console.log(`[ES] Index '${INDEX_NAME}' already exists.`);
            }
        } catch (error) {
            console.error('[ES] Initialization Error:', error);
            throw new Error('Could not initialize Elasticsearch client or index.');
        }
    }

    /**
     * 2.1 Indexing Logic: Indexes a single email document.
     */
    public async indexEmail(email: EmailDocument): Promise<void> {
        try {
            const response = await this.client.index({
                index: INDEX_NAME,
                id: email.id, // Use the IMAP UID as the document ID
                document: email,
            });
            // console.log(`[ES] Indexed email UID ${email.id} for ${email.accountId}`);
        } catch (error) {
            console.error(`[ES] Failed to index email UID ${email.id}:`, error);
        }
    }

    /**
     * 2.2 Search and Filtering Implementation
     * @param query Search string
     * @param accountId Optional filter by account
     * @param folder Optional filter by folder
     * @param page Pagination offset
     * @param size Pagination size
     */
    public async searchEmails(
        query: string, 
        accountId?: string, 
        folder?: string, 
        page: number = 0, 
        size: number = 20
    ): Promise<any> {
        const mustClauses: any[] = [];
        const filterClauses: any[] = [];
        
        // 2.2 Query Structure (Basic Search)
        if (query) {
            mustClauses.push({
                multi_match: {
                    query: query,
                    fields: ['subject', 'body', 'from', 'to'],
                    type: 'best_fields'
                }
            });
        } else {
             // If no search query, match all documents
            mustClauses.push({ match_all: {} });
        }

        // 2.2 Filtering: Use filter clause for fast, un-scored matching
        if (accountId) {
            filterClauses.push({ term: { accountId: accountId } });
        }
        if (folder) {
            filterClauses.push({ term: { folder: folder } });
        }

        try {
            const result = await this.client.search({
                index: INDEX_NAME,
                from: page * size,
                size: size,
                body: {
                    sort: [{ date: { order: 'desc' } }], // Sort results by date
                    query: {
                        bool: {
                            must: mustClauses,
                            filter: filterClauses.length > 0 ? filterClauses : undefined
                        }
                    }
                }
            });

            return {
                total: (result.hits.total as any).value,
                emails: result.hits.hits.map((hit: any) => hit._source as EmailDocument)
            };
        } catch (error) {
            console.error('[ES] Search Error:', error);
            throw new Error('Failed to execute search query.');
        }
    }
    public async updateEmailCategory(emailId: string, category: string): Promise<void> {
        try {
            await this.client.update({
                index: INDEX_NAME,
                id: emailId,
                doc: {
                    aiCategory: category
                }
            });
            // console.log(`[ES] Updated category for email ID ${emailId} to ${category}`);
        } catch (error) {
            console.error(`[ES] Failed to update category for email ID ${emailId}:`, error);
        }
    }
}