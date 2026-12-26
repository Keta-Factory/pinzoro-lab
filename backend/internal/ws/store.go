package ws

import (
	"context"
	"errors"
	"strconv"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

var (
	ErrDynamoPut    = errors.New("dynamodb_put_failed")
	ErrDynamoQuery  = errors.New("dynamodb_query_failed")
	ErrDynamoDelete = errors.New("dynamodb_delete_failed")
)

type DynamoClient interface {
	PutItem(ctx context.Context, params *dynamodb.PutItemInput, optFns ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error)
	Query(ctx context.Context, params *dynamodb.QueryInput, optFns ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error)
	DeleteItem(ctx context.Context, params *dynamodb.DeleteItemInput, optFns ...func(*dynamodb.Options)) (*dynamodb.DeleteItemOutput, error)
}

type DynamoStore struct {
	client    DynamoClient
	tableName string
	indexName string
}

func NewDynamoStore(client DynamoClient, tableName, indexName string) *DynamoStore {
	return &DynamoStore{
		client:    client,
		tableName: tableName,
		indexName: indexName,
	}
}

func (s *DynamoStore) Put(ctx context.Context, roomID, connectionID string, expiresAt int64) error {
	_, err := s.client.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(s.tableName),
		Item: map[string]types.AttributeValue{
			"roomId":       &types.AttributeValueMemberS{Value: roomID},
			"connectionId": &types.AttributeValueMemberS{Value: connectionID},
			"expiresAt":    &types.AttributeValueMemberN{Value: strconv.FormatInt(expiresAt, 10)},
		},
	})
	if err != nil {
		return ErrDynamoPut
	}
	return nil
}

func (s *DynamoStore) DeleteByConnectionID(ctx context.Context, connectionID string) error {
	out, err := s.client.Query(ctx, &dynamodb.QueryInput{
		TableName:              aws.String(s.tableName),
		IndexName:              aws.String(s.indexName),
		KeyConditionExpression: aws.String("connectionId = :cid"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":cid": &types.AttributeValueMemberS{Value: connectionID},
		},
	})
	if err != nil {
		return ErrDynamoQuery
	}

	for _, item := range out.Items {
		roomAttr, ok := item["roomId"].(*types.AttributeValueMemberS)
		if !ok || roomAttr.Value == "" {
			continue
		}
		_, err := s.client.DeleteItem(ctx, &dynamodb.DeleteItemInput{
			TableName: aws.String(s.tableName),
			Key: map[string]types.AttributeValue{
				"roomId":       &types.AttributeValueMemberS{Value: roomAttr.Value},
				"connectionId": &types.AttributeValueMemberS{Value: connectionID},
			},
		})
		if err != nil {
			return ErrDynamoDelete
		}
	}
	return nil
}
