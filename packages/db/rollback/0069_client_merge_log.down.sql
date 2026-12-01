-- Rolls back 0069_client_merge_log. The log of merges is dropped (merged clients stay merged; they can no longer be un-merged through the screen).
DROP TABLE client_merge;
