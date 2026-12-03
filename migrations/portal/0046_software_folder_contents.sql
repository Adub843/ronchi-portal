-- A SharePoint folder kept as one line (a machine's plc or HMI backup folder) can carry the list of
-- what is inside it, so people open it in the pop-up and take one file. The list itself is a small
-- JSON file in the bucket (software-tree/<file id>); this is how many files it names (NULL = not read yet).
ALTER TABLE software_files ADD COLUMN inner_files INTEGER;
