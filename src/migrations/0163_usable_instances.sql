-- S-BTN-243 / R-BTN-76: the account instances a repository may use, by resource. Derived from
-- resource_instances and instance_serves by triggers, so a lookup for one repository and resource
-- reads no other repository's accounts.
CREATE TABLE usable_instances (
  resource      TEXT NOT NULL,
  repository_id TEXT NOT NULL,
  instance      TEXT NOT NULL,
  PRIMARY KEY (resource, repository_id, instance)
);
CREATE INDEX usable_instances_by_instance ON usable_instances(instance);

INSERT INTO usable_instances (resource, repository_id, instance)
  SELECT DISTINCT s.resource, j.value, s.instance
  FROM instance_serves s JOIN resource_instances i ON i.name = s.instance, json_each(i.repositories) j;

CREATE TRIGGER usable_instances_instance_insert AFTER INSERT ON resource_instances BEGIN
  DELETE FROM usable_instances WHERE instance = NEW.name;
  INSERT INTO usable_instances (resource, repository_id, instance)
    SELECT DISTINCT s.resource, j.value, NEW.name FROM instance_serves s, json_each(NEW.repositories) j WHERE s.instance = NEW.name;
END;

CREATE TRIGGER usable_instances_instance_update AFTER UPDATE OF name, repositories ON resource_instances
WHEN OLD.name IS NOT NEW.name OR OLD.repositories IS NOT NEW.repositories BEGIN
  DELETE FROM usable_instances WHERE instance IN (OLD.name, NEW.name);
  INSERT INTO usable_instances (resource, repository_id, instance)
    SELECT DISTINCT s.resource, j.value, NEW.name FROM instance_serves s, json_each(NEW.repositories) j WHERE s.instance = NEW.name;
END;

CREATE TRIGGER usable_instances_instance_delete AFTER DELETE ON resource_instances BEGIN
  DELETE FROM usable_instances WHERE instance = OLD.name;
END;

CREATE TRIGGER usable_instances_serves_insert AFTER INSERT ON instance_serves BEGIN
  DELETE FROM usable_instances WHERE instance = NEW.instance AND resource = NEW.resource;
  INSERT INTO usable_instances (resource, repository_id, instance)
    SELECT DISTINCT NEW.resource, j.value, NEW.instance FROM resource_instances i, json_each(i.repositories) j WHERE i.name = NEW.instance;
END;

CREATE TRIGGER usable_instances_serves_update AFTER UPDATE ON instance_serves BEGIN
  DELETE FROM usable_instances WHERE instance = OLD.instance AND resource = OLD.resource;
  DELETE FROM usable_instances WHERE instance = NEW.instance AND resource = NEW.resource;
  INSERT INTO usable_instances (resource, repository_id, instance)
    SELECT DISTINCT NEW.resource, j.value, NEW.instance FROM resource_instances i, json_each(i.repositories) j WHERE i.name = NEW.instance;
END;

CREATE TRIGGER usable_instances_serves_delete AFTER DELETE ON instance_serves BEGIN
  DELETE FROM usable_instances WHERE instance = OLD.instance AND resource = OLD.resource;
END;
